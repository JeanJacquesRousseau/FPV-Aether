import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { readWallClock } from "../../src/environment/sessionClock";
import { createFlightModel } from "../../src/physics/registry";
import { applyReleaseSpawns } from "../../src/release/profile";
import { GeodataWorld } from "../../src/world/geodataWorld";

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

async function replay(clockStamp: string) {
  // The session clock is rendering-only. The flight model never receives it.
  readWallClock(new Date(clockStamp));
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
  const spawn = world.getSpawnPoints().find((item) => item.id === "pp-malecon-promenade") ?? world.getSpawnPoints()[0]!;
  const aircraft = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8"))).aircraft.find(
    (item) => item.id === "dji-fpv",
  )!;
  const model = createFlightModel(aircraft, null);
  model.init(aircraft, { position: { ...spawn.position }, yawRad: spawn.yawRad });
  for (let i = 0; i < 80; i++) {
    model.step(
      { throttle: i > 20 ? 0.55 : 0, roll: 0, pitch: 0, yaw: 0, armed: i > 10, environment: CALM_ENVIRONMENT },
      0.001,
      world,
    );
  }
  return model.getState();
}

describe("time of day stays out of physics", () => {
  it("replays the promenade bit-identically at different clock times", async () => {
    const morning = await replay("2026-12-30T07:00:00");
    const night = await replay("2026-12-30T23:00:00");
    expect(night).toEqual(morning);
    expect(Object.is(night.position.z, morning.position.z)).toBe(true);
  }, 180_000);
});
