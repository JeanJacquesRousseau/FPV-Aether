import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { GeodataWorld } from "../../src/world/geodataWorld";
import { raycastNed } from "../../src/world/nedCollision";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const SHORE = { north: -676, east: -414 };
const LAND = { north: -560, east: -360 };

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

function collisionMeshes(world: GeodataWorld, prefix: string): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  world.getRoot().traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.name.startsWith(prefix)) meshes.push(obj);
  });
  return meshes;
}

function hitsMesh(meshes: THREE.Mesh[], north: number, east: number, down: number): boolean {
  return meshes.some((mesh) => raycastNed(mesh, { x: north, y: east, z: down - 40 }, { x: 0, y: 0, z: 1 }, 80) !== null);
}

describe("Cabarete shoreline water", () => {
  it("keeps collision proxies off the rendered water at N -676, E -414", async () => {
    installPublicFetch();
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = catalog.locations.find((item) => item.id === "cabarete")!;
    const scene = new THREE.Scene();
    const world = new GeodataWorld(location, "cab-beach");
    await world.load({
      scene,
      camera: new THREE.PerspectiveCamera(),
      renderer: {} as THREE.WebGLRenderer,
    });
    world.setStreamingFocus({ x: SHORE.north, y: SHORE.east, z: -20 }, { x: 0, y: 0, z: 0 });
    world.update(new THREE.PerspectiveCamera());
    world.setStreamingFocus({ x: LAND.north, y: LAND.east, z: -20 }, { x: 0, y: 0, z: 0 });
    world.update(new THREE.PerspectiveCamera());
    await Promise.resolve();
    await Promise.resolve();
    scene.updateMatrixWorld(true);

    const collision = world.getRoot().getObjectByName("geodata-collision");
    expect(collision).toBeTruthy();
    expect(collision?.visible).toBe(false);

    const waterSample = world.sampleGround(SHORE.north, SHORE.east);
    expect(waterSample.loaded).toBe(true);
    expect(waterSample.water).toBe(true);
    expect(waterSample.surface).toBe("water");
    const waterDown = waterSample.loaded ? waterSample.down : 0;
    const waterHit = world.queryCollision(
      { x: SHORE.north, y: SHORE.east, z: waterDown - 40 },
      { x: 0, y: 0, z: 1 },
      80,
    );
    expect(waterHit?.surface).toBe("water");
    expect(Math.abs((waterHit?.point.z ?? Number.NaN) - waterDown)).toBeLessThan(0.5);

    const landSample = world.sampleGround(LAND.north, LAND.east);
    expect(landSample.loaded).toBe(true);
    expect(landSample.water).toBe(false);
    const landDown = landSample.loaded ? landSample.down : 0;
    const landHit = world.queryCollision({ x: LAND.north, y: LAND.east, z: landDown - 40 }, { x: 0, y: 0, z: 1 }, 80);
    expect(landHit?.surface).toBe("terrain");
    expect(Math.abs((landHit?.point.z ?? Number.NaN) - landDown)).toBeLessThan(0.5);

    const collisionTerrain = collisionMeshes(world, "collision-terrain-");
    const collisionWater = collisionMeshes(world, "collision-water-");
    expect(collisionTerrain.length).toBeGreaterThan(0);
    expect(collisionWater.length).toBeGreaterThan(0);
    expect(hitsMesh(collisionTerrain, SHORE.north, SHORE.east, waterDown)).toBe(false);
    expect(hitsMesh(collisionWater, SHORE.north, SHORE.east, waterDown)).toBe(true);
    expect(hitsMesh(collisionTerrain, LAND.north, LAND.east, landDown)).toBe(true);

    const visualWater: THREE.Mesh[] = [];
    world.getRoot().traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.name.startsWith("water-") && obj.visible) visualWater.push(obj);
    });
    expect(visualWater.length).toBeGreaterThan(0);
    world.unload();
  });
});
