import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { AetherPhysicsV1Model } from "../../src/physics/aetherPhysicsV1";
import type { FlightInputs } from "../../src/physics/types";
import { FlatWorld } from "../../src/physics/flatWorld";
import { applyFlightBounds } from "../../src/release/bounds";
import { RELEASE_PROFILE } from "../../src/release/profile";
import { PHYSICS_DT, SimulationLoop } from "../../src/sim/loop";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const box = RELEASE_PROFILE.bounds.playable;

function dji() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  const craft = catalog.aircraft.find((item) => item.id === "dji-fpv");
  if (!craft) throw new Error("missing dji-fpv");
  return craft;
}

function inputs(): FlightInputs {
  return { throttle: 0, roll: 0, pitch: 0, yaw: 0, armed: false, environment: CALM_ENVIRONMENT };
}

function flyFrom(position: { x: number; y: number; z: number }, velocity: { x: number; y: number; z: number }) {
  const model = new AetherPhysicsV1Model();
  model.init(dji(), { position, yawRad: 0 });
  model.overrideState({ ...model.getState(), position, velocity, armed: false });
  const loop = new SimulationLoop(model, new FlatWorld(0), {
    afterStep: (state) => {
      const bounded = applyFlightBounds(state.position, state.velocity);
      return { ...state, position: bounded.position, velocity: bounded.velocity };
    },
  });
  for (let i = 0; i < 200; i++) loop.advance(PHYSICS_DT, inputs);
  return model.getState();
}

describe("Malecón bounds clamp the physics state", () => {
  it("holds the craft on all four sides and at the ceiling", () => {
    const north = flyFrom({ x: box.maxNorth - 0.2, y: 0, z: -20 }, { x: 40, y: 0, z: 0 });
    expect(north.position.x).toBeLessThanOrEqual(box.maxNorth + 1e-6);
    expect(north.position.x).toBeGreaterThan(box.maxNorth - 1);
    expect(north.velocity.x).toBeLessThanOrEqual(0);

    const south = flyFrom({ x: box.minNorth + 0.2, y: 0, z: -20 }, { x: -40, y: 0, z: 0 });
    expect(south.position.x).toBeGreaterThanOrEqual(box.minNorth - 1e-6);
    expect(south.velocity.x).toBeGreaterThanOrEqual(0);

    const east = flyFrom({ x: 0, y: box.maxEast - 0.2, z: -20 }, { x: 0, y: 40, z: 0 });
    expect(east.position.y).toBeLessThanOrEqual(box.maxEast + 1e-6);
    expect(east.velocity.y).toBeLessThanOrEqual(0);

    const west = flyFrom({ x: 0, y: box.minEast + 0.2, z: -20 }, { x: 0, y: -40, z: 0 });
    expect(west.position.y).toBeGreaterThanOrEqual(box.minEast - 1e-6);
    expect(west.velocity.y).toBeGreaterThanOrEqual(0);

    const ceiling = flyFrom({ x: 0, y: 0, z: -(box.ceilingM - 0.2) }, { x: 0, y: 0, z: -40 });
    expect(-ceiling.position.z).toBeLessThanOrEqual(box.ceilingM + 1e-6);
    expect(ceiling.velocity.z).toBeGreaterThanOrEqual(0);
  });
});
