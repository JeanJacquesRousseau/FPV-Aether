import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { nedToRender, renderToNed } from "../../src/coords/nedRender";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { seaHorizonSkirtY } from "../../src/render/environment/calmSeaMaterial";
import { GeodataWorld } from "../../src/world/geodataWorld";
import type { MaleconHeroData } from "../../src/world/maleconHero";
import { decodeTerrainBin } from "../../src/world/terrainGrid";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const ORIGIN_ELEV_M = 9.5;

function installPublicFetch(): void {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "").replace(/^\//, "");
    try {
      return new Response(readFileSync(join(root, "public", path)), { status: 200 });
    } catch {
      return new Response("missing", { status: 404 });
    }
  }) as typeof fetch;
}

async function loadWorld(): Promise<GeodataWorld> {
  installPublicFetch();
  const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
  const location = catalog.locations.find((item) => item.id === "puerto-plata")!;
  const world = new GeodataWorld(location, "pp-malecon-promenade");
  const loaded = await world.load({
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    renderer: {} as THREE.WebGLRenderer,
  });
  expect(loaded.ok).toBe(true);
  return world;
}

async function stream(world: GeodataWorld, north: number, east: number): Promise<void> {
  world.setStreamingFocus({ x: north, y: east, z: -20 }, { x: 0, y: 0, z: 0 });
  world.update(new THREE.PerspectiveCamera());
  await Promise.resolve();
  await Promise.resolve();
  world.update(new THREE.PerspectiveCamera());
}

function densify(ring: Array<[number, number]>, stepM: number): Array<{ north: number; east: number }> {
  const points: Array<{ north: number; east: number }> = [];
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i]!;
    const b = ring[i + 1]!;
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(span / stepM));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      points.push({ north: a[0] + (b[0] - a[0]) * t, east: a[1] + (b[1] - a[1]) * t });
    }
  }
  return points;
}

function firstRenderHit(
  root: THREE.Object3D,
  north: number,
  east: number,
): { elevationM: number; water: boolean; name: string } | null {
  root.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  const origin = nedToRender({ x: north, y: east, z: -80 });
  const direction = nedToRender({ x: 0, y: 0, z: 1 }).normalize();
  raycaster.set(origin, direction);
  raycaster.far = 200;
  const hits = raycaster.intersectObject(root, true);
  for (const hit of hits) {
    let visible = true;
    let current: THREE.Object3D | null = hit.object;
    while (current) {
      if (!current.visible) {
        visible = false;
        break;
      }
      current = current.parent;
    }
    if (!visible) continue;
    const point = renderToNed(hit.point);
    const surface = hit.object.userData.surface;
    const name = hit.object.name || hit.object.parent?.name || "";
    const water = surface === "water" || /water|sea/i.test(name);
    return { elevationM: ORIGIN_ELEV_M - point.z, water, name };
  }
  return null;
}

describe("Malecón shore stays dry", () => {
  it("places the horizon skirt 0.25 m below Puerto Plata sea level", () => {
    expect(seaHorizonSkirtY(ORIGIN_ELEV_M)).toBeCloseTo(-9.75, 6);
    expect(seaHorizonSkirtY(0)).toBeCloseTo(-0.25, 6);
  });

  it("keeps the open-sea sheet outside the detailed heightfield", async () => {
    const world = await loadWorld();
    const sea = world.getRoot().getObjectByName("malecon-open-sea") as THREE.Mesh;
    expect(sea).toBeTruthy();
    expect(sea.userData.surface).toBe("water");
    expect((sea.material as THREE.Material).name).toBe("water");
    const grid = decodeTerrainBin(readFileSync(join(root, "public/maps/puerto-plata/terrain.bin")).buffer);
    const demMaxN = grid.minNorth + (grid.rows - 1) * grid.cellM;
    const demMaxE = grid.minEast + (grid.cols - 1) * grid.cellM;
    const position = sea.geometry.getAttribute("position");
    let outside = 0;
    for (let i = 0; i < position.count; i++) {
      const north = position.getX(i);
      const east = position.getY(i);
      const insideDem =
        north > grid.minNorth + 2.1 &&
        north < demMaxN - 2.1 &&
        east > grid.minEast + 2.1 &&
        east < demMaxE - 2.1;
      expect(insideDem, `open sea vertex ${north},${east} sits inside the heightfield`).toBe(false);
      if (north >= 1120 || east >= 2120 || east <= -1520) outside += 1;
    }
    expect(outside).toBeGreaterThan(0);
    world.unload();
  });

  it("keeps promenade and old-town streets at least 1 m above the sea", async () => {
    const world = await loadWorld();
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    const promenade = densify(hero.promenade, 35);
    const road = densify(hero.road, 45);
    const samples = [...promenade, ...road];
    expect(samples.length).toBeGreaterThanOrEqual(50);

    const visual = world.getRoot().getObjectByName("geodata-visual");
    expect(visual).toBeTruthy();

    let checked = 0;
    for (const sample of samples) {
      await stream(world, sample.north, sample.east);
      const ground = world.sampleGround(sample.north, sample.east);
      expect(ground.loaded, `${sample.north},${sample.east} ground loaded`).toBe(true);
      expect(ground.water, `${sample.north},${sample.east} classified as water`).toBe(false);
      const collisionElev = ground.down === null ? Number.NaN : ORIGIN_ELEV_M - ground.down;
      expect(collisionElev, `${sample.north},${sample.east} collision`).toBeGreaterThanOrEqual(1);

      const terrainElev = world.getTerrainElevationM(sample.north, sample.east);
      expect(terrainElev, `${sample.north},${sample.east} terrain`).toBeGreaterThanOrEqual(1);

      const hit = firstRenderHit(visual!, sample.north, sample.east);
      expect(hit, `${sample.north},${sample.east} render hit`).toBeTruthy();
      expect(hit!.water, `${sample.north},${sample.east} water mesh first (${hit!.name})`).toBe(false);
      expect(hit!.elevationM, `${sample.north},${sample.east} rendered height`).toBeGreaterThanOrEqual(1);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(50);
    world.unload();
  }, 120_000);
});
