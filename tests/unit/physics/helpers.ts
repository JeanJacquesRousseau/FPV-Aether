import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AircraftParams, FlightModeId } from "../../../src/physics/ref/aircraft-params.schema";
import { G } from "../../../src/physics/ref/math";
import { Simulator, type PilotInput } from "../../../src/physics/ref/simulator";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

export function loadParams(rel: string): AircraftParams {
  return JSON.parse(readFileSync(join(root, rel), "utf8")) as AircraftParams;
}

/**
 * P-* fixtures are physics extracts from the current drone-models catalog.
 * The PR #2 branch still has the pre-trim snapshot; this PR does not replace
 * data/drone-catalog.json. After that branch lands the trimmed file, these
 * extracts can be refreshed from data/drone-catalog.json.
 */
export const P5 = loadParams("tests/fixtures/ref-5in-freestyle.json");
export const PAV = loadParams("tests/fixtures/ref-dji-avata-2.json");
export const PMINI = loadParams("tests/fixtures/ref-dji-mini-3.json");
export const PRACE = loadParams("tests/fixtures/ref-5in-race.json");

export const ZERO: PilotInput = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
export const inp = (o: Partial<PilotInput>): PilotInput => ({ ...ZERO, ...o });

export function newSim(p: AircraftParams, mode: FlightModeId = "acro", dt?: number): Simulator {
  const s = new Simulator(p, { mode, dt });
  s.presetMotors(Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT));
  return s;
}

export function run(sim: Simulator, seconds: number, f: (t: number) => PilotInput): void {
  const n = Math.round(seconds / sim.dt);
  for (let i = 0; i < n; i++) sim.step(f(sim.time));
}

export function hoverThrottle(p: AircraftParams, mode: FlightModeId = "acro", infiniteBattery = false): number {
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 24; k++) {
    const mid = (lo + hi) / 2;
    const sim = newSim(p, mode);
    sim.battery.infinite = infiniteBattery;
    run(sim, 3, () => inp({ throttle: mid }));
    const a0 = -sim.body.s.p.z;
    run(sim, 5, () => inp({ throttle: mid }));
    const dAlt = -sim.body.s.p.z - a0;
    if (dAlt > 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

export function predictedHover(p: AircraftParams, sim: Simulator): number {
  const wHover = Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT);
  const wMax = p.propulsion.maxOmegaRadS * (sim.battery.voltage / p.propulsion.referenceVoltageV);
  const u = wHover / wMax;
  const idle = p.propulsion.idleOutput;
  return (u - idle) / (1 - idle);
}
