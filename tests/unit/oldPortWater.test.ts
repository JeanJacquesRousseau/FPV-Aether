import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { GeodataWorld } from "../../src/world/geodataWorld";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("Montreal inland water", () => {
  it("flags St. Lawrence water near the Old Port and reports water collision", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const path = url.replace(/^https?:\/\/[^/]+/, "").replace(/^\//, "");
      try {
        return new Response(readFileSync(join(root, "public", path)), { status: 200 });
      } catch {
        return new Response("missing", { status: 404 });
      }
    }) as typeof fetch;
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = catalog.locations.find((item) => item.id === "montreal")!;
    const world = new GeodataWorld(location, "mtl-old-port");
    await world.load({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      renderer: {} as THREE.WebGLRenderer,
    });
    const spawn = world.getSpawnPoints().find((item) => item.id === "mtl-old-port")!;
    let water: { north: number; east: number; down: number } | null = null;
    for (let north = spawn.position.x - 600; north <= spawn.position.x + 600 && !water; north += 20) {
      for (let east = spawn.position.y - 600; east <= spawn.position.y + 600 && !water; east += 20) {
        world.setStreamingFocus({ x: north, y: east, z: spawn.position.z }, { x: 0, y: 0, z: 0 });
        world.update(new THREE.PerspectiveCamera());
        await Promise.resolve();
        const sample = world.sampleGround(north, east);
        if (sample.loaded && sample.water && sample.down !== null) {
          water = { north, east, down: sample.down };
        }
      }
    }
    expect(water).not.toBeNull();
    const hit = world.queryCollision({ x: water!.north, y: water!.east, z: water!.down - 30 }, { x: 0, y: 0, z: 1 }, 60);
    expect(hit?.surface).toBe("water");
    world.unload();
  });
});
