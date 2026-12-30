/**
 * First-release golden condition: calm and sunny, Puerto Plata Malecón.
 * Values are defined in puerto-plata-calm-sunny.md ("Release preset values").
 * Colours are linear-sRGB unless marked sRGB hex. Angles in degrees.
 */
export interface ReleasePreset {
  readonly id: "puerto-plata-calm-sunny";
  readonly locationId: "puerto-plata";
  readonly aircraftId: "dji-fpv";
  readonly timeZone: "America/Santo_Domingo";
  readonly sun: {
    readonly mode: "fixed";
    readonly allowRealTime: true;
    readonly localDate: "2026-01-15";
    readonly localTime: "09:00";
    readonly utcOffsetHours: -4;
    readonly timeScale: 0;
    readonly sliderLocalHours: readonly [number, number];
    readonly sliderStepMinutes: 1;
    readonly elevationGeometricDeg: number;
    readonly elevationApparentDeg: number;
    readonly azimuthDeg: number;
  };
  readonly sky: {
    readonly model: "hosek-wilkie-low" | "hillaire-2020";
    readonly aod550: number;
    readonly angstromAlpha: number;
    readonly aerosolSingleScatteringAlbedo: number;
    readonly precipitableWaterCm: number;
    readonly ozoneDobson: number;
    readonly groundAlbedo: number;
    readonly visibilityM: number;
    readonly fogFallbackSrgb: string;
    readonly clouds: { readonly coverage: number; readonly type: "fair-weather-trade-cumulus"; readonly baseMslM: number };
  };
  readonly exposure: {
    readonly mode: "auto";
    readonly defaultEv100: number;
    readonly minEv100: number;
    readonly maxEv100: number;
    readonly adaptToDarkerS: number;
    readonly adaptToBrighterS: number;
    readonly toneMapper: "AgX";
    readonly toneMappingExposureAtDefaultEv: number;
  };
  readonly sea: {
    readonly deepColourSrgb: string;
    readonly deepColourLinear: readonly [number, number, number];
    readonly shallowColourSrgb: string;
    readonly shallowColourLinear: readonly [number, number, number];
    readonly shallowFullDepthM: number;
    readonly deepFullDepthM: number;
    readonly roughness: number;
    readonly specularF0: 0.02;
    readonly swellSignificantHeightM: number;
    readonly swellPeakPeriodS: number;
    readonly swellFromDeg: number;
    readonly windChop: false;
  };
  readonly wind: {
    readonly speed10Mps: 0;
    readonly gust10Mps: 0;
    readonly fromDeg: number;
    readonly turbulenceEnabled: false;
  };
  readonly atmosphere: {
    readonly referenceAltitudeMslM: 9.5;
    readonly temperatureC: number;
    readonly dewPointC: number;
    readonly relativeHumidity: number;
    readonly qnhPa: number;
    readonly pressurePa: number;
    readonly densityKgM3: number;
  };
}

export const PUERTO_PLATA_CALM_SUNNY: ReleasePreset = Object.freeze({
  id: "puerto-plata-calm-sunny",
  locationId: "puerto-plata",
  aircraftId: "dji-fpv",
  timeZone: "America/Santo_Domingo",
  sun: Object.freeze({
    mode: "fixed",
    allowRealTime: true,
    localDate: "2026-01-15",
    localTime: "09:00",
    utcOffsetHours: -4,
    timeScale: 0,
    sliderLocalHours: [6, 18.5] as readonly [number, number],
    sliderStepMinutes: 1,
    elevationGeometricDeg: 20.051,
    elevationApparentDeg: 20.095,
    azimuthDeg: 122.548,
  }),
  sky: Object.freeze({
    model: "hillaire-2020",
    aod550: 0.08,
    angstromAlpha: 0.5,
    aerosolSingleScatteringAlbedo: 0.97,
    precipitableWaterCm: 3.0,
    ozoneDobson: 260,
    groundAlbedo: 0.2,
    visibilityM: 50000,
    fogFallbackSrgb: "#c5d7e8",
    clouds: Object.freeze({ coverage: 0.15, type: "fair-weather-trade-cumulus", baseMslM: 600 }),
  }),
  exposure: Object.freeze({
    mode: "auto",
    defaultEv100: 14.0,
    minEv100: 11.5,
    maxEv100: 16.0,
    adaptToDarkerS: 1.5,
    adaptToBrighterS: 3.0,
    toneMapper: "AgX",
    toneMappingExposureAtDefaultEv: 5.0863e-5,
  }),
  sea: Object.freeze({
    deepColourSrgb: "#0b3d4f",
    deepColourLinear: [0.0033, 0.0467, 0.0782] as readonly [number, number, number],
    shallowColourSrgb: "#1fa6a0",
    shallowColourLinear: [0.0137, 0.3813, 0.3515] as readonly [number, number, number],
    shallowFullDepthM: 0.5,
    deepFullDepthM: 8,
    roughness: 0.06,
    specularF0: 0.02,
    swellSignificantHeightM: 0.6,
    swellPeakPeriodS: 8.0,
    swellFromDeg: 20,
    windChop: false,
  }),
  wind: Object.freeze({ speed10Mps: 0, gust10Mps: 0, fromDeg: 116, turbulenceEnabled: false }),
  atmosphere: Object.freeze({
    referenceAltitudeMslM: 9.5,
    temperatureC: 23.32,
    dewPointC: 21.53,
    relativeHumidity: 0.899,
    qnhPa: 101725.8,
    pressurePa: 101614.5,
    densityKgM3: 1.182615,
  }),
});

/**
 * Exposure compensation for the release Standard look, in EV.
 * The Standard look uses Khronos PBR Neutral, which renders the clear sky deep blue but darker
 * than the previous AgX pass. This lifts the exposure so sunlit ground keeps the AgX baseline
 * luminance (within ±10 %). Applied as toneMappingExposure × 2^RELEASE_EXPOSURE_COMP_EV.
 */
export const RELEASE_EXPOSURE_COMP_EV = 0.4;

/**
 * Apply the Maps MATERIAL_TABLE albedos (src/world/materials.ts) to tagged map surfaces.
 * Set to false to keep the authored map colours.
 */
export const APPLY_MAP_MATERIAL_TABLE = true;

export function releasePresetLocalHour(preset: ReleasePreset = PUERTO_PLATA_CALM_SUNNY): number {
  const [hours, minutes] = preset.sun.localTime.split(":").map(Number);
  return (hours ?? 0) + (minutes ?? 0) / 60;
}
