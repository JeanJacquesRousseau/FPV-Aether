/**
 * External environment interface (fed by the FPV Environment team).
 * Contract: /workspace/fpv-sim/environment-contract-physics.md.
 * All vectors in world NED, SI units.
 *
 * Sampling (implicit mode, agreed): physics calls sample(t, posNed) once at the start of each
 * physics step, with t = time at the start of the step. The returned object may be reused by the
 * provider, so physics reads it immediately and copies what it needs; it never retains the object.
 * Reference rate 1 kHz; 500 Hz (dt = 2 ms) must also work.
 */
import { v3, RHO_AIR } from "./math";
import type { Vec3 } from "./math";

export interface PrecipitationFactors {
  /** Multiplier on body and rotor drag; exactly 1 when dry. */
  dragMultiplier: number;
  /** Multiplier on thrust and aerodynamic motor torque; 1 unless icing/buildup. */
  thrustMultiplier: number;
  rainWaterContentKgM3?: number;
  snowWaterContentKgM3?: number;
  /** Not used by physics in v1 (added mass off). */
  targetAddedMassFraction?: number;
}

export interface BatteryFactors {
  capacityMultiplier: number;
  resistanceMultiplier: number;
}

export interface EnvironmentSample {
  /** Total wind velocity (mean + gust + turbulence) at the given time and position, world NED, m/s. */
  windNed: Vec3;
  /** Air density, kg/m^3. */
  density: number;
  temperatureK?: number;
  pressurePa?: number;
  densityRatio?: number;
  aglM?: number;
  altitudeMslM?: number;
  precipitation?: PrecipitationFactors;
  /** Optional; physics computes battery factors from its own cell temperature when absent. */
  battery?: BatteryFactors;
}

export interface Environment {
  /** Sample the atmosphere at simulation time t (s) and world position posNed (m). Must be deterministic for replay. */
  sample(t: number, posNed: Vec3): EnvironmentSample;
  reset?(seed?: number): void;
}

/** ISA sea level: 15 °C, 101325 Pa, rho = 1.225 kg/m^3. */
export const RHO0 = RHO_AIR;

/** Default environment: calm air, ISA sea level. */
export const CALM_ISA: Environment = {
  sample: () => ({ windNed: v3(0, 0, 0), density: RHO0, temperatureK: 288.15, pressurePa: 101325 }),
};

/** Constant wind helper (e.g. for tests). */
export function constantWind(windNed: Vec3, density = RHO0): Environment {
  return { sample: () => ({ windNed: { ...windNed }, density }) };
}

/**
 * ISA troposphere density from geometric altitude h (m) — optional helper for the environment provider.
 * rho = rho0 * (T/T0)^(g/(L*R) - 1), T = T0 - L*h, L = 0.0065 K/m.
 */
export function isaDensity(altitudeM: number): number {
  const T0 = 288.15, L = 0.0065;
  const T = T0 - L * altitudeM;
  return RHO0 * Math.pow(T / T0, 4.2559);
}

// ---- Battery temperature factors (same table as environment/src/environment/atmosphere.ts) ----
const BATTERY_TABLE: ReadonlyArray<readonly [number, number, number]> = [
  [-30, 0.40, 4.5],
  [-20, 0.50, 3.5],
  [-10, 0.65, 2.6],
  [0, 0.82, 1.8],
  [10, 0.92, 1.3],
  [20, 1.00, 1.0],
];

/** Capacity and resistance multipliers vs cell temperature (°C). 1/1 at >= 20 °C. */
export function batteryFactors(cellTemperatureC: number): BatteryFactors {
  const t = Math.min(20, Math.max(-30, cellTemperatureC));
  for (let i = 1; i < BATTERY_TABLE.length; i++) {
    const lo = BATTERY_TABLE[i - 1]!, hi = BATTERY_TABLE[i]!;
    if (t <= hi[0]) {
      const f = (t - lo[0]) / (hi[0] - lo[0]);
      return { capacityMultiplier: lo[1] + f * (hi[1] - lo[1]), resistanceMultiplier: lo[2] + f * (hi[2] - lo[2]) };
    }
  }
  return { capacityMultiplier: 1, resistanceMultiplier: 1 };
}

/**
 * Lumped battery thermal step (environment contract): dT/dt = (heatW - cooling·(T - ambient)) / C.
 * Defaults 1200 J/K, 3 W/K (1500 mAh 6S class). Scaled by pack mass in Simulator.
 */
export function stepBatteryTemperature(
  cellTemperatureC: number, ambientC: number, heatW: number, dt: number,
  thermalCapacityJPerK = 1200, coolingWPerK = 3,
): number {
  const equilibrium = ambientC + Math.max(0, heatW) / coolingWPerK;
  return equilibrium + (cellTemperatureC - equilibrium) * Math.exp(-dt * coolingWPerK / thermalCapacityJPerK);
}
