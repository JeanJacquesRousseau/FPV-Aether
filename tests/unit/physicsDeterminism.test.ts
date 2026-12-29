import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { FlatWorld } from "../../src/physics/flatWorld";
import { PlaceholderQuadModel } from "../../src/physics/placeholderQuad";
import { paramsFromAircraft, stepPlaceholderQuad } from "../../src/physics/placeholderQuadStep";
import type { FlightInputs, RigidBodyState } from "../../src/physics/types";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { PHYSICS_DT } from "../../src/sim/loop";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function freestyle() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  const craft = catalog.aircraft.find((item) => item.id === "generic-5-freestyle");
  if (!craft) throw new Error("missing freestyle");
  return craft;
}

function sequence(step: number): FlightInputs {
  const t = step * PHYSICS_DT;
  return {
    throttle: 0.35 + 0.25 * Math.sin(t * 3),
    roll: Math.sin(t * 5) * 0.6,
    pitch: Math.cos(t * 4) * 0.4,
    yaw: Math.sin(t * 2) * 0.3,
    armed: step > 10,
    environment: CALM_ENVIRONMENT,
  };
}

function run(steps: number): RigidBodyState {
  const aircraft = freestyle();
  const model = new PlaceholderQuadModel();
  const world = new FlatWorld(0);
  model.init(aircraft, { position: { x: 0, y: 0, z: -1.2 }, yawRad: 0 });
  for (let i = 0; i < steps; i++) {
    model.step(sequence(i), PHYSICS_DT, world);
  }
  return model.getState();
}

describe("placeholder physics determinism", () => {
  it("replays the same input sequence to a bit-identical state", () => {
    const a = run(1500);
    const b = run(1500);
    expect(a).toEqual(b);
    expect(Object.is(a.position.x, b.position.x)).toBe(true);
    expect(Object.is(a.position.y, b.position.y)).toBe(true);
    expect(Object.is(a.orientation.w, b.orientation.w)).toBe(true);
    expect(Object.is(a.time, b.time)).toBe(true);
    expect(a.time).toBeCloseTo(1500 * PHYSICS_DT, 10);
  });

  it("keeps the pure step free of wall-clock and random input", () => {
    const aircraft = freestyle();
    const params = paramsFromAircraft(aircraft);
    const world = new FlatWorld(0);
    const model = new PlaceholderQuadModel();
    model.init(aircraft, { position: { x: 0, y: 0, z: -0.2 }, yawRad: 0.2 });
    const start = model.getState();
    const inputs = sequence(40);

    const random = Math.random;
    const now = Date.now;
    Math.random = () => {
      throw new Error("Math.random used inside physics step");
    };
    Date.now = () => {
      throw new Error("Date.now used inside physics step");
    };
    try {
      const next = stepPlaceholderQuad(start, inputs, PHYSICS_DT, params, world);
      const again = stepPlaceholderQuad(start, inputs, PHYSICS_DT, params, world);
      expect(next).toEqual(again);
    } finally {
      Math.random = random;
      Date.now = now;
    }
  });
});
