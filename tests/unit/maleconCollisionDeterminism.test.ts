import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { createFlightModel } from "../../src/physics/registry";
import type { RigidBodyState } from "../../src/physics/types";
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

async function fly(spawnId: string, steps: number): Promise<RigidBodyState> {
  installPublicFetch();
  const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
  const location = applyReleaseSpawns(catalog.locations.find((item) => item.id === "puerto-plata")!, true);
  const world = new GeodataWorld(location, spawnId);
  const loaded = await world.load({
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    renderer: {} as THREE.WebGLRenderer,
  });
  expect(loaded.ok).toBe(true);
  const spawn = world.getSpawnPoints().find((item) => item.id === spawnId) ?? world.getSpawnPoints()[0]!;
  const aircraft = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8"))).aircraft.find(
    (item) => item.id === "dji-fpv",
  )!;
  const model = createFlightModel(aircraft, null);
  model.init(aircraft, { position: { ...spawn.position }, yawRad: spawn.yawRad });
  const grounded = model as typeof model & {
    placeOnGround?: (world: GeodataWorld, pose: { position: { x: number; y: number; z: number }; yawRad: number }) => void;
  };
  grounded.placeOnGround?.(world, { position: spawn.position, yawRad: spawn.yawRad });
  for (let i = 0; i < steps; i++) {
    model.step(
      {
        throttle: i > 40 ? 0.62 : 0,
        roll: 0.05,
        pitch: -0.02,
        yaw: 0.01,
        armed: i > 20,
        environment: CALM_ENVIRONMENT,
      },
      0.001,
      world,
    );
  }
  return model.getState();
}

function expectBitIdentical(a: RigidBodyState, b: RigidBodyState): void {
  expect(a).toEqual(b);
  expect(Object.is(a.position.x, b.position.x)).toBe(true);
  expect(Object.is(a.position.y, b.position.y)).toBe(true);
  expect(Object.is(a.position.z, b.position.z)).toBe(true);
  expect(Object.is(a.velocity.x, b.velocity.x)).toBe(true);
  expect(Object.is(a.orientation.w, b.orientation.w)).toBe(true);
  expect(Object.is(a.angularVelocity.z, b.angularVelocity.z)).toBe(true);
  expect(Object.is(a.time, b.time)).toBe(true);
}

describe("Malecón contact determinism", () => {
  it("replays promenade, east, west, and beach contacts to a bit-identical state", async () => {
    for (const spawnId of ["pp-malecon-promenade", "pp-malecon-east", "pp-malecon-west", "pp-long-beach"]) {
      const first = await fly(spawnId, 240);
      const second = await fly(spawnId, 240);
      expectBitIdentical(first, second);
    }
  }, 180_000);
});
