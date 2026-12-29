import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatWorld } from "../../src/physics/flatWorld";
import { PlaceholderQuadModel } from "../../src/physics/placeholderQuad";
import { PHYSICS_DT, PHYSICS_HZ, SimulationLoop } from "../../src/sim/loop";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("simulation loop", () => {
  it("runs a fixed number of physics steps independent of a 60 Hz frame", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const aircraft = catalog.aircraft[0]!;
    const model = new PlaceholderQuadModel();
    model.init(aircraft, { position: { x: 0, y: 1, z: 0 }, yawRad: 0 });
    const loop = new SimulationLoop(model, new FlatWorld());
    let steps = 0;
    // One second of 60 Hz frames should produce about PHYSICS_HZ steps.
    for (let i = 0; i < 60; i++) {
      steps += loop.advance(1 / 60, () => ({
        throttle: 0,
        roll: 0,
        pitch: 0,
        yaw: 0,
        armed: false,
      }));
    }
    expect(PHYSICS_HZ).toBe(500);
    expect(steps).toBeGreaterThanOrEqual(499);
    expect(steps).toBeLessThanOrEqual(500);
    expect(loop.getCurrentState().time).toBeCloseTo(steps * PHYSICS_DT, 10);
  });
});
