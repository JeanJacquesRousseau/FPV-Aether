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

export function loadCatalogCraft(id: string): AircraftParams {
  const cat = JSON.parse(readFileSync(join(root, "data/drone-catalog.json"), "utf8")) as {
    aircraft: Array<AircraftParams & { catalog?: unknown }>;
  };
  const found = cat.aircraft.find((item) => item.id === id);
  if (!found) throw new Error(`missing catalog craft ${id}`);
  const { catalog, ...physics } = found;
  return { ...physics, catalog } as AircraftParams;
}

export const P5 = loadCatalogCraft("iflight-nazgul-evoque-f5-v3");
export const PAV = loadCatalogCraft("dji-avata-2");
export const PMINI = loadCatalogCraft("dji-mini-3");
export const PRACE = loadCatalogCraft("generic-5-race");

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

/**
 * Altitude-hold throttle. Altitude is up-positive, so a positive error
 * (target above current) commands more throttle. NED down is positive.
 */
export function altitudeHoldThrottle(
  sim: Simulator,
  targetAltM: number,
  hover: number,
): number {
  const altitudeM = -sim.body.s.p.z;
  const errorM = targetAltM - altitudeM;
  const climbMps = -sim.body.s.v.z;
  const throttle = hover + 0.25 * errorM - 0.08 * climbMps;
  return Math.max(0, Math.min(1, throttle));
}

export function predictedHover(p: AircraftParams, sim: Simulator): number {
  const wHover = Math.sqrt((p.mass.auwKg * G) / 4 / p.propulsion.kT);
  const wMax = p.propulsion.maxOmegaRadS * (sim.battery.voltage / p.propulsion.referenceVoltageV);
  const u = wHover / wMax;
  const idle = p.propulsion.idleOutput;
  return (u - idle) / (1 - idle);
}
