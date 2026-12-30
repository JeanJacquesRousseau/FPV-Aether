import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { GeodataWorld } from "../../src/world/geodataWorld";
import { waterOuterRing, type WaterPolygon } from "../../src/world/waterMask";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const WATER_WORLDS = ["puerto-plata", "cabarete", "montreal"] as const;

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

function polygonCentroid(ring: Array<[number, number]>): { north: number; east: number } {
  let north = 0;
  let east = 0;
  for (const [n, e] of ring) {
    north += n;
    east += e;
  }
  return { north: north / ring.length, east: east / ring.length };
}

async function streamAround(world: GeodataWorld, north: number, east: number, down: number): Promise<void> {
  world.setStreamingFocus({ x: north, y: east, z: down - 15 }, { x: 0, y: 0, z: 0 });
  world.update(new THREE.PerspectiveCamera());
  await Promise.resolve();
  await Promise.resolve();
}

describe("water mesh and contact", () => {
  for (const locationId of WATER_WORLDS) {
    it(`builds a tagged water mesh for ${locationId} and reports water hits`, async () => {
      installPublicFetch();
      const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
      const location = catalog.locations.find((item) => item.id === locationId)!;
      const polygons = (JSON.parse(readFileSync(join(root, "public/maps", locationId, "water.json"), "utf8")) as {
        polygons: WaterPolygon[];
      }).polygons;
      const world = new GeodataWorld(location);
      await world.load({
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(),
        renderer: {} as THREE.WebGLRenderer,
      });

      let north = 0;
      let east = 0;
      if (polygons.length > 0) {
        const centroid = polygonCentroid(waterOuterRing(polygons[0]!));
        north = centroid.north;
        east = centroid.east;
      } else if (locationId === "cabarete") {
        north = 456;
        east = -568;
      }
      await streamAround(world, north, east, 0);
      let sample = world.sampleGround(north, east);
      if (!sample.loaded || !sample.water) {
        let found = false;
        for (let n = north - 400; n <= north + 400 && !found; n += 20) {
          for (let e = east - 400; e <= east + 400 && !found; e += 20) {
            await streamAround(world, n, e, 0);
            const candidate = world.sampleGround(n, e);
            if (candidate.loaded && candidate.water && candidate.down !== null) {
              north = n;
              east = e;
              sample = candidate;
              found = true;
            }
          }
        }
      }
      expect(sample.loaded).toBe(true);
      expect(sample.water).toBe(true);
      const down = sample.loaded ? sample.down : 0;
      const hit = world.queryCollision({ x: north, y: east, z: down - 40 }, { x: 0, y: 0, z: 1 }, 80);
      expect(hit).not.toBeNull();
      expect(hit?.surface).toBe("water");

      const meshes: THREE.Mesh[] = [];
      world.getRoot().traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.userData.surface === "water") meshes.push(obj);
      });
      expect(meshes.length).toBeGreaterThan(0);
      for (const mesh of meshes) {
        expect((mesh.material as THREE.MeshStandardMaterial).name).toBe("water");
      }
      world.unload();
    }, 60_000);
  }
});
