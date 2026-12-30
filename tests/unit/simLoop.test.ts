import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatWorld } from "../../src/physics/flatWorld";
import { PlaceholderQuadModel } from "../../src/physics/placeholderQuad";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { PHYSICS_DT, PHYSICS_HZ, SimulationLoop } from "../../src/sim/loop";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("simulation loop", () => {
  it("runs a fixed number of physics steps independent of a 60 Hz frame", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const aircraft = catalog.aircraft[0]!;
    const model = new PlaceholderQuadModel();
    model.init(aircraft, { position: { x: 0, y: 0, z: -1 }, yawRad: 0 });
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
        environment: CALM_ENVIRONMENT,
      }));
    }
    expect(PHYSICS_HZ).toBe(1000);
    expect(PHYSICS_DT).toBe(0.001);
    expect(steps).toBeGreaterThanOrEqual(999);
    expect(steps).toBeLessThanOrEqual(1000);
    expect(loop.getCurrentState().time).toBeCloseTo(steps * PHYSICS_DT, 10);
  });

  it("keeps the physics rate configurable", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const aircraft = catalog.aircraft[0]!;
    const model = new PlaceholderQuadModel();
    model.init(aircraft, { position: { x: 0, y: 0, z: -1 }, yawRad: 0 });
    const loop = new SimulationLoop(model, new FlatWorld(), { physicsHz: 500 });
    let steps = 0;
    for (let i = 0; i < 60; i++) {
      steps += loop.advance(1 / 60, () => ({
        throttle: 0,
        roll: 0,
        pitch: 0,
        yaw: 0,
        armed: false,
        environment: CALM_ENVIRONMENT,
      }));
    }
    expect(loop.physicsHz).toBe(500);
    expect(loop.physicsDt).toBe(0.002);
    expect(steps).toBeGreaterThanOrEqual(499);
    expect(steps).toBeLessThanOrEqual(500);
  });

  it("P-INT-06: caps substeps at 50 and drops excess accumulated time", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const aircraft = catalog.aircraft[0]!;
    const model = new PlaceholderQuadModel();
    model.init(aircraft, { position: { x: 0, y: 0, z: -1 }, yawRad: 0 });
    const loop = new SimulationLoop(model, new FlatWorld());
    const steps = loop.advance(2, () => ({
      throttle: 0,
      roll: 0,
      pitch: 0,
      yaw: 0,
      armed: false,
      environment: CALM_ENVIRONMENT,
    }));
    expect(steps).toBe(50);
    expect(loop.getCurrentState().time).toBeCloseTo(50 * PHYSICS_DT, 10);
    expect(loop.getStats().droppedTimeS).toBeCloseTo(2 - 50 * PHYSICS_DT, 10);

    const configurable = new SimulationLoop(model, new FlatWorld(), { maxStepsPerFrame: 10 });
    const limited = configurable.advance(0.05, () => ({
      throttle: 0,
      roll: 0,
      pitch: 0,
      yaw: 0,
      armed: false,
      environment: CALM_ENVIRONMENT,
    }));
    expect(limited).toBe(10);
    expect(configurable.getStats().droppedTimeS).toBeGreaterThan(0);
  });

  it("lets a 250 ms slow frame catch up when the live loop allows 250 steps", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const aircraft = catalog.aircraft[0]!;
    const model = new PlaceholderQuadModel();
    model.init(aircraft, { position: { x: 0, y: 0, z: -1 }, yawRad: 0 });
    const loop = new SimulationLoop(model, new FlatWorld(), { maxStepsPerFrame: 250 });
    const steps = loop.advance(0.25, () => ({
      throttle: 0,
      roll: 0,
      pitch: 0,
      yaw: 0,
      armed: false,
      environment: CALM_ENVIRONMENT,
    }));
    expect(steps).toBeGreaterThanOrEqual(249);
    expect(steps).toBeLessThanOrEqual(250);
    expect(loop.getStats().droppedTimeS).toBeLessThan(PHYSICS_DT);
    const stalled = loop.advance(1.5, () => ({
      throttle: 0,
      roll: 0,
      pitch: 0,
      yaw: 0,
      armed: false,
      environment: CALM_ENVIRONMENT,
    }));
    expect(stalled).toBe(250);
    expect(loop.getStats().droppedTimeS).toBeGreaterThan(1);
  });
});
