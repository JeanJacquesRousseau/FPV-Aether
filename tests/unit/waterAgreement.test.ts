import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { GeodataWorld } from "../../src/world/geodataWorld";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const MAPS = ["cabarete", "puerto-plata"] as const;

function installPublicFetch(): void {
  if (typeof globalThis.ProgressEvent === "undefined") {
    globalThis.ProgressEvent = class ProgressEvent extends Event {
      readonly lengthComputable: boolean;
      readonly loaded: number;
      readonly total: number;
      constructor(type: string, init: ProgressEventInit = {}) {
        super(type);
        this.lengthComputable = Boolean(init.lengthComputable);
        this.loaded = init.loaded ?? 0;
        this.total = init.total ?? 0;
      }
    } as typeof ProgressEvent;
  }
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

async function streamAround(world: GeodataWorld, north: number, east: number): Promise<void> {
  world.setStreamingFocus({ x: north, y: east, z: -20 }, { x: 0, y: 0, z: 0 });
  world.update(new THREE.PerspectiveCamera());
  await Promise.resolve();
  await Promise.resolve();
}

describe("ground, collision, and rendered water agree", () => {
  for (const locationId of MAPS) {
    it(`sweeps ${locationId} and finds no land/water disagreements`, async () => {
      installPublicFetch();
      const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
      const location = catalog.locations.find((item) => item.id === locationId)!;
      const world = new GeodataWorld(location);
      const loaded = await world.load({
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(),
        renderer: {} as THREE.WebGLRenderer,
      });
      expect(loaded.ok).toBe(true);

      let compared = 0;
      let disagreements = 0;
      const examples: string[] = [];
      for (let north = -640; north <= 640; north += 32) {
        for (let east = -640; east <= 640; east += 32) {
          await streamAround(world, north, east);
          const sample = world.sampleGround(north, east);
          if (!sample.loaded || sample.down === null) continue;
          const hit = world.queryCollision({ x: north, y: east, z: sample.down - 40 }, { x: 0, y: 0, z: 1 }, 80);
          if (!hit) continue;
          if (hit.surface === "building" || hit.surface === "landmark") continue;
          compared += 1;
          const collisionWater = hit.surface === "water";
          if (sample.water !== collisionWater) {
            disagreements += 1;
            if (examples.length < 6) {
              examples.push(`N ${north} E ${east}: sample=${sample.water} collision=${hit.surface}`);
            }
          }
        }
      }
      world.unload();
      expect(compared).toBeGreaterThan(100);
      expect(disagreements, examples.join("; ")).toBe(0);
    }, 60_000);
  }
});
