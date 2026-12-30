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
import { decodeBackdrop } from "../../src/world/maleconHero";
import { WaterPolygonIndex, waterOuterRing, type WaterPolygon } from "../../src/world/waterMask";
import { decodeTerrainBin, sampleTerrainHeight } from "../../src/world/terrainGrid";
import { EnvironmentRenderer } from "../../src/render/environment/environmentRenderer";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";
import { PUERTO_PLATA_CALM_SUNNY } from "../../src/environment/releasePreset";
import { EnvironmentModel } from "../../src/environment/environment";
import { releaseCalmSunny } from "../../src/environment/presets";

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
    const seaMaterial = sea.material as THREE.MeshStandardMaterial;
    expect(seaMaterial.polygonOffset).toBe(true);

    const normal = sea.geometry.getAttribute("normal");
    expect(normal).toBeTruthy();
    for (let i = 0; i < normal.count; i++) {
      expect(normal.getZ(i), "open-sea sheet must face up").toBeLessThan(-0.9);
    }
    world.unload();
  });

  it("keeps backdrop land above 0.5 m drawn above the sea", async () => {
    const world = await loadWorld();
    const backdrop = decodeBackdrop(readFileSync(join(root, "public/maps/puerto-plata/terrain-backdrop.bin")).buffer);
    const dem = decodeTerrainBin(readFileSync(join(root, "public/maps/puerto-plata/terrain.bin")).buffer);
    const water = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/water.json"), "utf8")) as { polygons: WaterPolygon[] };
    const waterIndex = new WaterPolygonIndex(
      water.polygons.map((poly) => ({ outer: waterOuterRing(poly), inners: poly.inners ?? [], ring: waterOuterRing(poly) })),
    );
    const visual = world.getRoot().getObjectByName("geodata-visual");
    expect(visual).toBeTruthy();
    const samples: Array<[number, number]> = [[1199, -1700], [1089, -1560], [1159, -1760], [-1471, 2589], [-1721, 2759]];
    for (let north = 1080; north <= 1230; north += 10) {
      for (let east = -1760; east <= -1560; east += 20) samples.push([north, east]);
    }
    for (let north = -1800; north <= -1400; north += 40) {
      for (let east = 2400; east <= 2800; east += 40) samples.push([north, east]);
    }
    let checked = 0;
    for (const [north, east] of samples) {
      const source = sampleTerrainHeight(backdrop, north, east);
      if (source === null || source <= 0.5) continue;
      if (sampleTerrainHeight(dem, north, east) !== null) continue;
      if (waterIndex.contains(north, east)) continue;
      const hit = firstRenderHit(visual!, north, east);
      expect(hit, `${north},${east} render hit`).toBeTruthy();
      expect(hit!.water, `${north},${east} water first (${hit!.name}) source=${source}`).toBe(false);
      expect(hit!.elevationM, `${north},${east} drawn height`).toBeGreaterThan(0);
      const ground = world.sampleGround(north, east);
      expect(ground.loaded && !ground.water, `${north},${east} collision land`).toBe(true);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(20);
    const example = firstRenderHit(visual!, 1199, -1700);
    expect(example?.water).toBe(false);
    expect(example!.elevationM).toBeGreaterThan(1.5);
    world.unload();
  }, 60_000);

  it("matches render and collision on the raised outer coastal fringe", async () => {
    const world = await loadWorld();
    const dem = decodeTerrainBin(readFileSync(join(root, "public/maps/puerto-plata/terrain.bin")).buffer);
    const visual = world.getRoot().getObjectByName("geodata-visual");
    expect(visual).toBeTruthy();
    const samples: Array<[number, number]> = [[1179, -1860]];
    for (let north = 1139; north <= 1229; north += 10) {
      for (let east = -1890; east <= -1590; east += 10) samples.push([north, east]);
    }
    for (let north = -1921; north <= -1251; north += 10) {
      for (let east = 2159; east <= 2979; east += 10) samples.push([north, east]);
    }
    let raised = 0;
    for (const [north, east] of samples) {
      if (sampleTerrainHeight(dem, north, east) !== null) continue;
      const hit = firstRenderHit(visual!, north, east);
      if (!hit || hit.water || hit.elevationM <= 0) continue;
      const ground = world.sampleGround(north, east);
      const collision = world.queryCollision({ x: north, y: east, z: -40 }, { x: 0, y: 0, z: 1 }, 80);
      expect(ground.loaded && !ground.water, `${north},${east} sampleGround land`).toBe(true);
      expect(collision?.surface, `${north},${east} collision surface`).not.toBe("water");
      const groundElev = ground.down === null ? Number.NaN : ORIGIN_ELEV_M - ground.down;
      const hitElev = collision ? ORIGIN_ELEV_M - collision.point.z : Number.NaN;
      expect(Math.abs(hit!.elevationM - groundElev), `${north},${east} sample height`).toBeLessThanOrEqual(0.1);
      expect(Math.abs(hit!.elevationM - hitElev), `${north},${east} ray height`).toBeLessThanOrEqual(0.1);
      raised += 1;
    }
    expect(raised).toBeGreaterThanOrEqual(111);
    const repro = world.queryCollision({ x: 1179, y: -1860, z: -40 }, { x: 0, y: 0, z: 1 }, 80);
    expect(repro?.surface).not.toBe("water");
    expect(ORIGIN_ELEV_M - (repro?.point.z ?? 0)).toBeGreaterThan(1);
    world.unload();
  }, 120_000);

  it("applies the calm-sea material to water chunks streamed in later", async () => {
    const world = await loadWorld();
    const scene = new THREE.Scene();
    scene.add(world.getRoot());
    const renderer = {
      shadowMap: { enabled: true },
      toneMapping: THREE.AgXToneMapping,
      toneMappingExposure: 1,
      setPixelRatio() {},
      getDrawingBufferSize(target: THREE.Vector2) {
        return target.set(16, 16);
      },
      setRenderTarget() {},
      render() {},
    } as unknown as THREE.WebGLRenderer;
    const env = new EnvironmentRenderer({ scene, renderer });
    env.attachWorld(world, ENVIRONMENT_LOCATIONS["puerto-plata"], "America/Santo_Domingo");
    env.setClock("2026-01-15", 9);
    env.applyReleaseLook(PUERTO_PLATA_CALM_SUNNY);
    const model = new EnvironmentModel(releaseCalmSunny().config);

    const calmCount = () => {
      let calm = 0;
      let water = 0;
      world.getRoot().traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || !obj.name.startsWith("water-")) return;
        water += 1;
        const material = obj.material as THREE.Material;
        if (material.userData.calmSeaUniforms && obj.geometry.getAttribute("waterDepthM")) calm += 1;
      });
      return { calm, water };
    };

    const before = calmCount();
    expect(before.water).toBeGreaterThan(0);
    expect(before.calm).toBe(before.water);

    await stream(world, -1130, 1750);
    const streamed = calmCount();
    expect(streamed.water).toBeGreaterThan(before.water);

    env.update(new THREE.PerspectiveCamera(), 0, model, false, { x: 0, y: 0, z: 0 });
    const after = calmCount();
    expect(after.water).toBe(streamed.water);
    expect(after.calm).toBe(after.water);

    env.dispose();
    world.unload();
  }, 60_000);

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
