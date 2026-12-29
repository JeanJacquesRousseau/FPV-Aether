import { describe, expect, it } from "vitest";
import { CALM_ENVIRONMENT } from "../../../src/environment/calm";
import { createNeutralTestEnvironment, NEUTRAL_ENVIRONMENT } from "../../../src/environment/neutral";
import { AetherPhysicsV1Model } from "../../../src/physics/aetherPhysicsV1";
import { FlatWorld } from "../../../src/physics/flatWorld";
import type { Environment } from "../../../src/physics/ref/environment";
import { RHO0 } from "../../../src/physics/ref/environment";
import { parseAircraftCatalog } from "../../../src/data/aircraftCatalog";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hoverThrottle, inp, newSim, P5, run } from "./helpers";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function nazgul() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  const craft = catalog.aircraft.find((item) => item.id === "iflight-nazgul-evoque-f5-v3");
  if (!craft) throw new Error("missing nazgul");
  return craft;
}

function sampleEnv(partial: {
  density?: number;
  densityRatio?: number;
  dragMultiplier?: number;
  thrustMultiplier?: number;
  windNed?: { x: number; y: number; z: number };
}): Environment {
  return {
    sample: () => ({
      windNed: partial.windNed ?? { x: 0, y: 0, z: 0 },
      density: partial.density ?? RHO0,
      densityRatio: partial.densityRatio,
      precipitation: {
        dragMultiplier: partial.dragMultiplier ?? 1,
        thrustMultiplier: partial.thrustMultiplier ?? 1,
      },
    }),
  };
}

function fixedOmegaThrust(env: Environment): number {
  const sim = newSim(P5, "acro");
  sim.environment = env;
  sim.battery.infinite = true;
  sim.step(inp({ throttle: 1 }));
  sim.motors.forEach((motor) => {
    motor.omega = P5.propulsion.maxOmegaRadS;
  });
  sim.step(inp({ throttle: 1 }));
  sim.motors.forEach((motor) => {
    motor.omega = P5.propulsion.maxOmegaRadS;
  });
  return sim.motorThrustSum();
}

function snapshot(env: Environment): string {
  const sim = newSim(P5, "acro");
  sim.environment = env;
  const h = hoverThrottle(P5);
  run(sim, 2, (t) => inp({ throttle: h, roll: 0.2 * Math.sin(t) }));
  return JSON.stringify({
    p: sim.body.s.p,
    v: sim.body.s.v,
    q: sim.body.s.q,
    omega: sim.motors.map((motor) => motor.omega),
    voltage: sim.battery.voltage,
    temp: sim.batteryTemperatureC,
  });
}

describe("F5-4 environment sample factors", () => {
  it("applies densityRatio 0.8163 once to thrust", () => {
    const sea = fixedOmegaThrust(sampleEnv({ density: RHO0, densityRatio: 1 }));
    const thin = fixedOmegaThrust(sampleEnv({ density: 1.0, densityRatio: 1 / RHO0 }));
    const ratio = thin / sea;
    expect(Math.abs(ratio / (1 / RHO0) - 1)).toBeLessThan(0.005);
    expect(Math.abs(ratio / ((1 / RHO0) * (1 / RHO0)) - 1)).toBeGreaterThan(0.05);
  });

  it("applies precipitation thrustMultiplier once", () => {
    const dry = fixedOmegaThrust(sampleEnv({ thrustMultiplier: 1 }));
    const iced = fixedOmegaThrust(sampleEnv({ thrustMultiplier: 0.5 }));
    expect(iced / dry).toBeCloseTo(0.5, 6);
  });

  it("applies precipitation dragMultiplier once", () => {
    const fly = (dragMultiplier: number) => {
      const sim = newSim(P5, "acro");
      sim.environment = sampleEnv({ dragMultiplier });
      sim.battery.infinite = true;
      sim.body.s.v = { x: 20, y: 0, z: 0 };
      sim.armed = false;
      sim.presetMotors(0);
      const v0 = sim.body.s.v.x;
      sim.step(inp({}));
      return v0 - sim.body.s.v.x;
    };
    const dry = fly(1);
    const wet = fly(2);
    expect(dry).toBeGreaterThan(0);
    expect(wet / dry).toBeCloseTo(2, 2);
  });

  it("keeps the neutral sampler bitwise-identical to the previous calm sample", () => {
    const legacyCalm: Environment = {
      sample: () => ({
        windNed: { x: 0, y: 0, z: 0 },
        density: RHO0,
        temperatureK: 288.15,
        pressurePa: 101325,
      }),
    };
    expect(snapshot(NEUTRAL_ENVIRONMENT)).toBe(snapshot(legacyCalm));
    expect(snapshot(CALM_ENVIRONMENT)).toBe(snapshot(createNeutralTestEnvironment()));
  });

  it("owns battery cell temperature and self-heats from 20 °C", () => {
    const sim = newSim(P5, "acro");
    expect(sim.batteryTemperatureC).toBe(20);
    const h = hoverThrottle(P5);
    run(sim, 3, () => inp({ throttle: Math.max(h, 0.6) }));
    expect(sim.batteryTemperatureC).toBeGreaterThan(20);
    expect(sim.battery.resistanceMultiplier).toBe(1);
  });

  it("samples the environment once per aether-physics-v1 step", () => {
    let samples = 0;
    const env: Environment = {
      sample: (t, pos) => {
        samples += 1;
        return NEUTRAL_ENVIRONMENT.sample(t, pos);
      },
    };
    const model = new AetherPhysicsV1Model();
    model.init(nazgul(), { position: { x: 0, y: 0, z: -2 }, yawRad: 0 });
    const world = new FlatWorld(0);
    model.step(
      { throttle: 0.3, roll: 0, pitch: 0, yaw: 0, armed: true, environment: env },
      0.001,
      world,
    );
    expect(samples).toBe(1);
  });
});
