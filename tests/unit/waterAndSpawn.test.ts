import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { GeodataWorld } from "../../src/world/geodataWorld";
import { isWaterSurface } from "../../src/world/waterMask";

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

describe("spawn altitude and water", () => {
  it("treats the Malecón promenade as land and sea level as water", () => {
    expect(isWaterSurface({ elevationM: 9.3, north: 0, east: 0, coastal: true, polygons: [] })).toBe(false);
    expect(isWaterSurface({ elevationM: 0.1, north: 0, east: 0, coastal: true, polygons: [] })).toBe(true);
  });

  it("spawns Cabarete beach at the listed AGL before any render", async () => {
    installPublicFetch();
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = catalog.locations.find((item) => item.id === "cabarete")!;
    const world = new GeodataWorld(location, "cab-beach");
    await world.load({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      renderer: {} as THREE.WebGLRenderer,
    });
    const spawn = world.getSpawnPoints().find((item) => item.id === "cab-beach")!;
    const sampledTerrainM = world.getTerrainElevationM(spawn.position.x, spawn.position.y);
    const spawnElevationM = location.origin.elevationM - spawn.position.z;
    expect(Number.isFinite(sampledTerrainM)).toBe(true);
    expect(spawnElevationM).toBeCloseTo(sampledTerrainM + 10, 1);
    world.unload();
  });

  it("samples pp-malecon as land", async () => {
    installPublicFetch();
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = catalog.locations.find((item) => item.id === "puerto-plata")!;
    const world = new GeodataWorld(location, "pp-malecon");
    await world.load({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      renderer: {} as THREE.WebGLRenderer,
    });
    const spawn = world.respawn("pp-malecon");
    const sample = world.sampleGround(spawn.position.x, spawn.position.y);
    expect(sample.loaded).toBe(true);
    if (sample.loaded) {
      expect(sample.water).toBe(false);
      expect(location.origin.elevationM - sample.down).toBeGreaterThan(5);
    }
    world.unload();
  });

  it("spawns pp-malecon at sampled terrain plus 10 m AGL", async () => {
    installPublicFetch();
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = catalog.locations.find((item) => item.id === "puerto-plata")!;
    const world = new GeodataWorld(location, "pp-malecon");
    await world.load({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      renderer: {} as THREE.WebGLRenderer,
    });
    const spawn = world.respawn("pp-malecon");
    const sampledTerrainM = world.getTerrainElevationM(spawn.position.x, spawn.position.y);
    const spawnElevationM = location.origin.elevationM - spawn.position.z;
    expect(Number.isFinite(sampledTerrainM)).toBe(true);
    expect(spawnElevationM).toBeCloseTo(sampledTerrainM + 10, 1);
    world.unload();
  });
});
