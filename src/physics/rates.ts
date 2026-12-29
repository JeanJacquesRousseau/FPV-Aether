import type { AircraftRates } from "../data/aircraftParams";
import { clamp } from "./math";

export type RateAxisIndex = 0 | 1 | 2;

/** Legacy per-axis Betaflight rates used by older tests and the previous catalog. */
export interface LegacyRateAxis {
  rcRate: number;
  superRate: number;
  expo: number;
}

/**
 * Betaflight expo for the classic rates type.
 * stick is -1..1. expo is 0..1.
 */
export function applyExpo(stick: number, expo: number): number {
  const x = clamp(stick, -1, 1);
  const e = clamp(expo, 0, 1);
  return x * (1 - e) + e * x * x * x;
}

/**
 * Classic Betaflight rates.
 * rcRate is the configurator fraction (1.0 = 200 deg/s at full stick before super).
 * superRate is 0..0.99. expo is 0..1.
 */
export function betaflightRateDeg(stick: number, rates: LegacyRateAxis): number {
  const commanded = applyExpo(stick, rates.expo);
  const abs = Math.abs(commanded);
  let rate = 200 * rates.rcRate * commanded;
  if (rates.superRate > 0) {
    const factor = 1 - abs * rates.superRate;
    rate /= Math.max(factor, 0.01);
  }
  return rate;
}

export function betaflightRateRad(stick: number, rates: LegacyRateAxis): number {
  return (betaflightRateDeg(stick, rates) * Math.PI) / 180;
}

/**
 * Betaflight Actual rates, matching firmware `applyActualRates`.
 * Catalog values are CLI numbers:
 * - rcRate 20 → 200 deg/s center sensitivity
 * - superRate 67 → 670 deg/s max
 * - expo 20 → 0.20
 */
export function actualRateDeg(stick: number, rcRate: number, superRate: number, expo: number): number {
  const rcCommandf = clamp(stick, -1, 1);
  const rcCommandfAbs = Math.abs(rcCommandf);
  const expof = clamp(expo, 0, 100) / 100;
  const curved =
    rcCommandfAbs * (rcCommandf ** 5 * expof + rcCommandf * (1 - expof));
  const centerSensitivity = rcRate * 10;
  const maxRate = superRate * 10;
  const stickMovement = Math.max(0, maxRate - centerSensitivity);
  return rcCommandf * centerSensitivity + stickMovement * curved;
}

export function axisRateDeg(stick: number, rates: AircraftRates, axis: RateAxisIndex): number {
  if (rates.type === "actual") {
    return actualRateDeg(stick, rates.rcRate[axis], rates.superRate[axis], rates.expo[axis]);
  }
  return betaflightRateDeg(stick, {
    rcRate: rates.rcRate[axis],
    superRate: rates.superRate[axis],
    expo: rates.expo[axis] > 1 ? rates.expo[axis] / 100 : rates.expo[axis],
  });
}

export function axisRateRad(stick: number, rates: AircraftRates, axis: RateAxisIndex): number {
  return (axisRateDeg(stick, rates, axis) * Math.PI) / 180;
}
