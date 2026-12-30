/**
 * Single rates implementation for the app: the physics-team reference.
 * Catalog / parameter files store Betaflight configurator units.
 * `Rates.setpoint` divides rcRate, super rate and expo by 100 for classic
 * Betaflight rates, and divides only expo by 100 for Actual rates.
 */
import type { AircraftRates } from "../data/aircraftParams";
import { actualRates, betaflightRates, Rates } from "./ref/rates";

export {
  actualRates,
  applyDeadband,
  betaflightRates,
  BETAFLIGHT_FREESTYLE_RATES,
  DJI_FPV_STOCK_RATES,
  Rates,
  type AxisRates,
  type RatePreset,
  type RatesType,
} from "./ref/rates";

export type RateAxisIndex = 0 | 1 | 2;

/** Legacy helper used by older tests. `rates` are configurator/100 internals. */
export interface LegacyRateAxis {
  rcRate: number;
  superRate: number;
  expo: number;
}

export function applyExpo(stick: number, expo: number): number {
  const x = Math.min(1, Math.max(-1, stick));
  const e = Math.min(1, Math.max(0, expo));
  const abs = Math.abs(x);
  if (e === 0) return x;
  return x * abs * abs * abs * e + x * (1 - e);
}

/** Classic Betaflight rates. Arguments are configurator values / 100, matching rc.c. */
export function betaflightRateDeg(stick: number, rates: LegacyRateAxis): number {
  return betaflightRates(stick, rates.rcRate, rates.superRate, rates.expo);
}

export function betaflightRateRad(stick: number, rates: LegacyRateAxis): number {
  return (betaflightRateDeg(stick, rates) * Math.PI) / 180;
}

/**
 * Actual rates. `rcRate` and `superRate` are configurator units (×10 inside);
 * `expo` is the configurator expo 0..100.
 */
export function actualRateDeg(stick: number, rcRate: number, superRate: number, expo: number): number {
  return actualRates(stick, rcRate, superRate, expo);
}

export function axisRateDeg(stick: number, rates: AircraftRates, axis: RateAxisIndex): number {
  return new Rates(rates.type, rates.rcRate, rates.superRate, rates.expo).setpoint(axis, stick);
}

export function axisRateRad(stick: number, rates: AircraftRates, axis: RateAxisIndex): number {
  return (axisRateDeg(stick, rates, axis) * Math.PI) / 180;
}
