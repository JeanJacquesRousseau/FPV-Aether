import type { RateAxis } from "../data/aircraftCatalog";
import { clamp } from "./math";

/**
 * Betaflight-style actual rates.
 * stick is -1..1 after expo. Returns degrees per second.
 *
 * rcCommand' = (1 - expo) * x + expo * x^3
 * rate = 200 * rcRate * rcCommand'
 * if superRate > 0: rate /= (1 - |rcCommand'| * superRate)
 */
export function applyExpo(stick: number, expo: number): number {
  const x = clamp(stick, -1, 1);
  const e = clamp(expo, 0, 1);
  return x * (1 - e) + e * x * x * x;
}

export function betaflightRateDeg(stick: number, rates: RateAxis): number {
  const commanded = applyExpo(stick, rates.expo);
  const abs = Math.abs(commanded);
  let rate = 200 * rates.rcRate * commanded;
  if (rates.superRate > 0) {
    const factor = 1 - abs * rates.superRate;
    rate /= Math.max(factor, 0.01);
  }
  return rate;
}

export function betaflightRateRad(stick: number, rates: RateAxis): number {
  return (betaflightRateDeg(stick, rates) * Math.PI) / 180;
}
