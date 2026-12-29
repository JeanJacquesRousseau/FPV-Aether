import { clamp, type AtmosphereConfig, type AtmosphereSample, type BatteryFactors, type PrecipitationConfig, type PrecipitationFactors, type ThermalEnvironment } from "./types";

export const RHO0 = 1.225;
export const ISA_P0 = 101325;
export const ISA_T0 = 288.15;
export const G = 9.80665;
export const LAPSE_K_PER_M = 0.0065;
export const R_DRY = 287.05287;
export const R_VAPOR = 461.495;

export const ISA_ATMOSPHERE: Readonly<AtmosphereConfig> = Object.freeze({
  referenceAltitudeMslM: 0,
  temperatureC: 15,
  pressurePa: 101325,
  relativeHumidity: 0,
});

/** Troposphere only; altitude is clamped to -500..11000 m MSL. */
export function sampleAtmosphere(altitudeMslM: number, a: Readonly<AtmosphereConfig>, out: AtmosphereSample): AtmosphereSample {
  const z = a.uniform === true ? a.referenceAltitudeMslM : clamp(altitudeMslM, -500, 11000);
  const tr = a.temperatureC + 273.15;
  const t = tr - LAPSE_K_PER_M * (z - a.referenceAltitudeMslM);
  const p = a.pressurePa * Math.pow(t / tr, G / (LAPSE_K_PER_M * R_DRY));
  const tc = t - 273.15;
  const es = 611.2 * Math.exp(17.62 * tc / (243.12 + tc));
  const e = Math.min(p, clamp(a.relativeHumidity, 0, 1) * es);
  out.temperatureK = t;
  out.pressurePa = p;
  if (t === ISA_T0 && p === ISA_P0 && e === 0) {
    // Exact standard sea-level value, identical to FPV Physics CALM_ISA.
    out.densityKgM3 = RHO0;
  } else if (e === 0) {
    out.densityKgM3 = RHO0 * (p / ISA_P0) / (t / ISA_T0);
  } else {
    // Moist air: water vapour has the relative density R_dry / R_vapour at equal pressure and temperature.
    out.densityKgM3 = RHO0 * ((p - e) / ISA_P0 + (e / ISA_P0) * (R_DRY / R_VAPOR)) / (t / ISA_T0);
  }
  return out;
}

export const RAIN_FALL_MPS = 7;
export const SNOW_FALL_MPS = 1;

/**
 * Estimated limit for the optional icing/buildup model: 15% thrust loss.
 * Experimental UAV propeller icing shows roughly 10-20% early thrust-coefficient loss
 * (Aerospace Science and Technology, 2025, S127096382500848X). Severe icing can be much worse.
 */
export const MAX_BUILDUP_THRUST_LOSS = 0.15;

/** Estimate: target buildup fraction. Wet snow, snow below freezing, and freezing rain contribute. */
export function buildupTarget(rainMmH: number, snowWaterMmH: number, temperatureC: number): number {
  if (temperatureC > 2 || temperatureC < -20) return 0;
  const snow = snowWaterMmH * 1.0;
  const freezingRain = temperatureC <= 0 ? rainMmH * 0.5 : 0;
  return clamp((snow + freezingRain) / 2, 0, 1);
}

/**
 * Estimate: convective cooling of the reference pack.
 * 3 W/K at 5 m/s relative airspeed; 1.8 W/K in still air; capped at 7.5 W/K.
 */
export function coolingFactors(relativeAirspeedMps: number, temperatureK: number, out: ThermalEnvironment): ThermalEnvironment {
  const v = Math.max(0, relativeAirspeedMps);
  const m = Math.min(2.5, 0.6 + 0.4 * Math.sqrt(v / 5));
  out.ambientTemperatureC = temperatureK - 273.15;
  out.coolingMultiplier = m;
  out.referenceCoolingWPerK = 3 * m;
  return out;
}

/** Engineering estimates for light precipitation; not measured aircraft data. */
export function precipitationFactors(p: Readonly<PrecipitationConfig>, temperatureK: number, out: PrecipitationFactors): PrecipitationFactors {
  const rain = Math.max(0, p.rainMmH);
  const snow = Math.max(0, p.snowWaterMmH);
  out.rainWaterContentKgM3 = rain / 3600 / RAIN_FALL_MPS;
  out.snowWaterContentKgM3 = snow / 3600 / SNOW_FALL_MPS;
  out.dragMultiplier = 1 + Math.min(0.03, 0.0015 * rain + 0.01 * snow);
  // Default: rain and snow do not reduce thrust. EnvironmentModel applies opt-in icing/buildup.
  out.thrustMultiplier = p.icingAndBuildupEnabled === true
    ? 1 - MAX_BUILDUP_THRUST_LOSS * buildupTarget(rain, snow, temperatureK - 273.15)
    : 1;
  out.targetAddedMassFraction = Math.min(0.02, 0.001 * rain + 0.004 * snow);
  return out;
}

const BATTERY_TABLE: ReadonlyArray<readonly [number, number, number]> = [
  [-30, 0.40, 4.5],
  [-20, 0.50, 3.5],
  [-10, 0.65, 2.6],
  [0, 0.82, 1.8],
  [10, 0.92, 1.3],
  [20, 1.00, 1.0],
];

/** Input is battery cell temperature, which may differ from ambient air temperature. */
export function batteryFactors(cellTemperatureC: number, out: BatteryFactors = { capacityMultiplier: 1, resistanceMultiplier: 1 }): BatteryFactors {
  const t = clamp(cellTemperatureC, -30, 20);
  for (let i = 1; i < BATTERY_TABLE.length; i++) {
    const lo = BATTERY_TABLE[i - 1]!;
    const hi = BATTERY_TABLE[i]!;
    if (t <= hi[0]) {
      const f = (t - lo[0]) / (hi[0] - lo[0]);
      out.capacityMultiplier = lo[1] + f * (hi[1] - lo[1]);
      out.resistanceMultiplier = lo[2] + f * (hi[2] - lo[2]);
      return out;
    }
  }
  out.capacityMultiplier = 1;
  out.resistanceMultiplier = 1;
  return out;
}

/** Initial cell temperature proposed to Physics when starting a flight. Physics owns subsequent cell state. */
export function initialBatteryTemperatureC(coldSoak: boolean, ambientTemperatureC: number): number {
  return coldSoak ? ambientTemperatureC : 20;
}
