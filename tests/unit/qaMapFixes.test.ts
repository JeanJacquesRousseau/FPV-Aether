import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { GeodataWorld } from "../../src/world/geodataWorld";
import { materialFromOsmTags } from "../../src/world/surfaceMaterial";
import { sweepNedLocal } from "../../src/world/sweepCollision";
import { buildBvh, installBvh } from "../../src/world/bvh";
import { pointInRing, type MaleconHeroData } from "../../src/world/maleconHero";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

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
}

describe("QA map fixes", () => {
  it("F11-6 fort roof is the ground surface", async () => {
    const world = await loadWorld();
    await stream(world, -6.5, 15.6);
    const sample = world.sampleGround(-6.5, 15.6);
    const hit = world.queryCollision({ x: -6.5, y: 15.6, z: -20 }, { x: 0, y: 0, z: 1 }, 40);
    expect(sample.loaded && sample.surface).toBe("landmark");
    expect(hit?.surface).toBe("landmark");
    expect(sample.loaded && sample.down).toBeCloseTo(hit!.point.z, 2);
    expect(9.5 - hit!.point.z).toBeGreaterThan(11);
    const sweep = world.sweepCollision({ x: -6.5, y: 15.6, z: hit!.point.z - 2 }, { x: -6.5, y: 15.6, z: hit!.point.z + 1 }, 0.2);
    expect(sweep.hit).toBe(true);
    world.unload();
  }, 60_000);

  it("F11-7 water samples sit on sea level", async () => {
    const world = await loadWorld();
    const spawn = world.getSpawnPoints().find((item) => item.id === "pp-malecon-promenade")!;
    let sample = world.sampleGround(spawn.position.x, spawn.position.y);
    for (let step = 10; step <= 200; step += 10) {
      await stream(world, spawn.position.x + step, spawn.position.y);
      sample = world.sampleGround(spawn.position.x + step, spawn.position.y);
      if (sample.loaded && sample.water) break;
    }
    expect(sample.loaded && sample.water).toBe(true);
    expect(sample.loaded && sample.down).toBeCloseTo(9.5, 2);
    world.unload();
  }, 60_000);

  it("F11-15 a ray from the sea toward the promenade hits the seawall", async () => {
    const world = await loadWorld();
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    const wall = hero.seawall[Math.floor(hero.seawall.length / 2)]!;
    const next = hero.seawall[Math.floor(hero.seawall.length / 2) + 1]!;
    const dn = next[0] - wall[0];
    const de = next[1] - wall[1];
    const len = Math.hypot(dn, de) || 1;
    const sn = de / len;
    const se = -dn / len;
    const sea = { x: wall[0] + sn * 12, y: wall[1] + se * 12, z: 8.5 };
    await stream(world, sea.x, sea.y);
    const hit = world.queryCollision(sea, { x: -sn, y: -se, z: 0 }, 20);
    expect(hit).not.toBeNull();
    expect(hit!.distance).toBeLessThan(14);
    world.unload();
  }, 60_000);

  it("F10-7 thin plane sweeps register contact", () => {
    installBvh();
    const geometry = new THREE.PlaneGeometry(4, 4);
    geometry.rotateY(Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    mesh.userData.material = "concrete";
    const root = new THREE.Group();
    root.add(mesh);
    buildBvh(root);
    const across = sweepNedLocal(root, { x: -0.125, y: 0, z: 0 }, { x: 0.375, y: 0, z: 0 }, 0.01);
    const endpoint = sweepNedLocal(root, { x: -0.5, y: 0, z: 0 }, { x: -0.09, y: 0, z: 0 }, 0.1);
    expect(across.hit).toBe(true);
    expect(endpoint.hit).toBe(true);
  });

  it("release spawns stay within 2 m of the GLO-30 references", async () => {
    const world = await loadWorld();
    const refs = { "pp-malecon-promenade": 12.5, "pp-malecon-east": 6.1, "pp-malecon-west": 7.394 };
    for (const [id, reference] of Object.entries(refs)) {
      const spawn = world.getSpawnPoints().find((item) => item.id === id)!;
      await stream(world, spawn.position.x, spawn.position.y);
      const sampled = world.getTerrainElevationM(spawn.position.x, spawn.position.y);
      expect(Math.abs(sampled - reference)).toBeLessThan(2);
    }
    world.unload();
  }, 60_000);

  it("F10-9 unpaved paths are not asphalt and notice is not snow", () => {
    expect(materialFromOsmTags({ highway: "track", surface: "unpaved" })).toBe("grass");
    expect(materialFromOsmTags({ highway: "path", surface: "grass" })).toBe("grass");
    expect(materialFromOsmTags({ surface: "notice" })).not.toBe("snow");
  });

  it("F11-9 hero props stay outside building footprints", () => {
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    const buildings = (JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/buildings.json"), "utf8")) as {
      buildings: Array<{ ring: Array<[number, number]> }>;
    }).buildings;
    const inside = hero.props.filter((prop) => buildings.some((building) => pointInRing(prop.north, prop.east, building.ring)));
    expect(inside).toEqual([]);
  });
});
