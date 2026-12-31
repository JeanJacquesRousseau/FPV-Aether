import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { createFlightModel } from "../../src/physics/registry";
import { applyReleaseSpawns } from "../../src/release/profile";
import { GeodataWorld } from "../../src/world/geodataWorld";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const budgetMs = Number(process.env.AETHER_CONTACT_STEP_MS ?? 0.2);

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

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

describe("resting contact step budget", () => {
  it("keeps the median Malecón contact step inside the configured budget", async () => {
    installPublicFetch();
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = applyReleaseSpawns(catalog.locations.find((item) => item.id === "puerto-plata")!, true);
    const world = new GeodataWorld(location, "pp-malecon-promenade");
    const loaded = await world.load({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      renderer: {} as THREE.WebGLRenderer,
    });
    expect(loaded.ok).toBe(true);
    world.preloadAllChunks();
    const spawn = world.getSpawnPoints().find((item) => item.id === "pp-malecon-promenade") ?? world.getSpawnPoints()[0]!;
    const aircraft = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8"))).aircraft.find(
      (item) => item.id === "dji-fpv",
    )!;
    const model = createFlightModel(aircraft, null);
    model.init(aircraft, { position: { ...spawn.position }, yawRad: spawn.yawRad });
    (model as { placeOnGround?: (world: GeodataWorld, spawn: { position: { x: number; y: number; z: number }; yawRad: number }) => void }).placeOnGround?.(world, {
      position: { ...spawn.position },
      yawRad: spawn.yawRad,
    });
    const idle = { throttle: 0, roll: 0, pitch: 0, yaw: 0, armed: false, environment: CALM_ENVIRONMENT };
    for (let i = 0; i < 80; i++) model.step(idle, 0.001, world);
    const samples: number[] = [];
    for (let i = 0; i < 120; i++) {
      const t0 = performance.now();
      model.step(idle, 0.001, world);
      samples.push(performance.now() - t0);
    }
    const mid = median(samples);
    console.log(`median resting contact step ${mid.toFixed(3)} ms, budget ${budgetMs} ms`);
    expect(model.getState().onGround).toBe(true);
    expect(mid, `median contact step ${mid.toFixed(3)} ms`).toBeLessThanOrEqual(budgetMs);
  }, 300_000);
});
