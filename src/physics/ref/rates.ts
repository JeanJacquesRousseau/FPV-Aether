/**
 * Betaflight rate curves, re-implemented from the formulas in
 * betaflight src/main/fc/rc.c (tag 2026.12.2, commit f2dcc02). Not copied code (Betaflight is GPL-3.0).
 * Input: rcCommandf in [-1, 1] after deadband. Output: deg/s.
 */
import { clamp } from "./math";

export interface AxisRates {
  rcRate: number;   // configurator value / 100 for Betaflight rates; configurator value for Actual
  rate: number;     // super rate (Betaflight) or max rate (Actual), configurator units
  expo: number;     // configurator expo / 100, 0..1
}

const RC_RATE_INCREMENTAL = 14.54;

/** applyBetaflightRates(). rcRate/superRate/expo are configurator values / 100 (e.g. 1.00, 0.70, 0.50), i.e. the internal values used by rc.c. */
export function betaflightRates(x: number, rcRateCfg: number, superRateCfg: number, expoCfg: number): number {
  const abs = Math.abs(x);
  let rc = x;
  if (expoCfg !== 0) {
    const e = expoCfg; // fraction = rcExpo / 100, as in rc.c
    rc = x * abs * abs * abs * e + x * (1 - e);
  }
  let rcRate = rcRateCfg;
  if (rcRate > 2.0) rcRate += RC_RATE_INCREMENTAL * (rcRate - 2.0);
  let angleRate = 200.0 * rcRate * rc;
  if (superRateCfg !== 0) {
    const f = 1.0 / clamp(1.0 - abs * superRateCfg, 0.01, 1.0);
    angleRate *= f;
  }
  return angleRate;
}

/**
 * applyActualRates(). rcRates*10 = centre sensitivity (deg/s), rates*10 = max rate (deg/s).
 * Note: source computes expof = |x| * (x^5 * e + x * (1 - e)).
 */
export function actualRates(x: number, rcRateCfg: number, maxRateCfg: number, expoCfg: number): number {
  const abs = Math.abs(x);
  const e = expoCfg / 100.0; // rc.c: expof = rcExpo / 100
  const expo = abs * (x * x * x * x * x * e + x * (1 - e));
  const centre = rcRateCfg * 10.0;
  const movement = Math.max(0, maxRateCfg * 10.0 - centre);
  return x * centre + movement * expo;
}

/** fapplyDeadband + rescale: (x - sign(x)*db) / (1 - db) outside db, else 0. rc.c updateRcCommands. */
export function applyDeadband(x: number, deadband: number): number {
  if (deadband <= 0) return x;
  if (Math.abs(x) < deadband) return 0;
  return (x >= 0 ? x - deadband : x + deadband) / (1 - deadband);
}

export type RatesType = "betaflight" | "actual";

export class Rates {
  constructor(
    public type: RatesType,
    public rcRate: [number, number, number],
    public rate: [number, number, number],
    public expo: [number, number, number],
  ) {}

  /**
   * Setpoint for axis 0=roll,1=pitch,2=yaw, deg/s.
   * Parameters are stored in Betaflight configurator units (schema). Conversion as in rc.c:
   * Betaflight rates: rcRates/100, rates/100, rcExpo/100. Actual rates: rcRates and rates used x10, rcExpo/100.
   */
  setpoint(axis: 0 | 1 | 2, x: number): number {
    return this.type === "actual"
      ? actualRates(x, this.rcRate[axis], this.rate[axis], this.expo[axis])
      : betaflightRates(x, this.rcRate[axis] / 100, this.rate[axis] / 100, this.expo[axis] / 100);
  }

  /** getMaxRcRate: setpoint at full stick. */
  maxRate(axis: 0 | 1 | 2): number {
    return Math.abs(this.setpoint(axis, 1));
  }
}

export interface RatePreset {
  type: RatesType;
  rcRate: [number, number, number];
  superRate: [number, number, number];
  expo: [number, number, number];
}

/** DJI FPV stock Manual-mode rates: Actual 160/420/0.54 on roll, pitch, and yaw. */
export const DJI_FPV_STOCK_RATES: RatePreset = {
  type: "actual",
  rcRate: [16, 16, 16],
  superRate: [42, 42, 42],
  expo: [54, 54, 54],
};

/** Optional Betaflight freestyle preset: Actual 70/670/0.54. */
export const BETAFLIGHT_FREESTYLE_RATES: RatePreset = {
  type: "actual",
  rcRate: [7, 7, 7],
  superRate: [67, 67, 67],
  expo: [54, 54, 54],
};
