import { G, sampleAtmosphere } from "./atmosphere";
import { ENVIRONMENT_LOCATIONS } from "./maps";
import { createCalmConfig } from "./environment";
import { PUERTO_PLATA_CALM_SUNNY } from "./releasePreset";
import type { AtmosphereConfig, EnvironmentConfig, EnvironmentLocation, PrecipitationConfig, VisualWeatherConfig, WindConfig } from "./types";
import { clamp } from "./types";

export interface DiurnalPoint {
  hour: number;
  speed10Mps: number;
  gust10Mps: number;
  fromDeg: number;
  temperatureC: number;
}

export interface WeatherPreset {
  id: string;
  name: string;
  city: "generic" | "montreal" | "puerto-plata" | "cabarete";
  /** Local civil date and time at the map. */
  date: string;
  hour: number;
  config: EnvironmentConfig;
  diurnal?: DiurnalPoint[];
  shower?: { periodS: number; durationS: number; rampS: number; peakRainMmH: number };
}

function point(hour: number, speed10Mps: number, gust10Mps: number, fromDeg: number, temperatureC: number): DiurnalPoint {
  return { hour, speed10Mps, gust10Mps, fromDeg, temperatureC };
}

/** Pressure at sea level is reduced to the reference altitude using local temperature. */
function pressureAt(altitude: number, temperatureC: number): number {
  const t0 = temperatureC + 273.15 + 0.0065 * altitude;
  return 101325 * Math.pow((temperatureC + 273.15) / t0, G / (0.0065 * 287.05287));
}

function preset(
  id: string, name: string, city: WeatherPreset["city"], date: string, hour: number,
  wind: Partial<WindConfig>, atmosphere: Partial<AtmosphereConfig>,
  precipitation: Partial<PrecipitationConfig> = {}, visual: Partial<VisualWeatherConfig> = {},
): WeatherPreset {
  const c = createCalmConfig();
  c.id = id;
  Object.assign(c.wind, { profile: "log", turbulenceEnabled: true }, wind);
  Object.assign(c.atmosphere, atmosphere);
  c.atmosphere.pressurePa = pressureAt(c.atmosphere.referenceAltitudeMslM, c.atmosphere.temperatureC);
  Object.assign(c.precipitation, precipitation);
  Object.assign(c.visual, visual);
  return { id, name, city, date, hour, config: c };
}

/**
 * First-release golden condition. Not added to createPresets(): release/slice-1 owns the preset list
 * and the Puerto Plata default, so this factory only converts PUERTO_PLATA_CALM_SUNNY to a WeatherPreset.
 */
export function releaseCalmSunny(): WeatherPreset {
  const r = PUERTO_PLATA_CALM_SUNNY;
  const c = createCalmConfig();
  c.id = r.id;
  Object.assign(c.wind, {
    speed10Mps: r.wind.speed10Mps, gust10Mps: r.wind.gust10Mps, fromDeg: r.wind.fromDeg,
    profile: "uniform", turbulenceEnabled: r.wind.turbulenceEnabled, convectiveSigmaMps: 0,
  });
  Object.assign(c.atmosphere, {
    referenceAltitudeMslM: r.atmosphere.referenceAltitudeMslM,
    temperatureC: r.atmosphere.temperatureC,
    pressurePa: r.atmosphere.pressurePa,
    relativeHumidity: r.atmosphere.relativeHumidity,
  });
  Object.assign(c.visual, {
    cloudCover: r.sky.clouds.coverage, cloudBaseMslM: r.sky.clouds.baseMslM,
    cloudThicknessM: 500, visibilityM: r.sky.visibilityM, initialWetness: 0, initialSnowDepthM: 0,
  });
  const [hh, mm] = r.sun.localTime.split(":").map(Number);
  return { id: r.id, name: "Puerto Plata — calm and sunny", city: "puerto-plata", date: r.sun.localDate, hour: hh! + mm! / 60, config: c };
}

export function createPresets(): WeatherPreset[] {
  const calm = createCalmConfig();
  const pp = [
    point(2,3.0,7.1,134,24.4), point(6,2.8,6.5,137,23.8),
    point(9,3.0,7.8,109,27.0), point(12,4.7,11.8,77,29.0),
    point(15,5.1,12.9,79,28.3), point(18,4.4,10.5,93,26.7),
    point(21,3.7,8.7,115,25.8),
  ];
  const cab = [
    point(2,2.4,5.0,133,24.2), point(6,2.2,4.5,140,23.5),
    point(9,2.7,6.8,117,26.8), point(12,4.3,10.7,86,29.3),
    point(15,5.1,12.4,79,28.7), point(18,4.2,10.0,93,26.9),
    point(21,3.2,6.8,115,25.8),
  ];
  const cabStrong = [
    point(6,1.5,2.5,135,25.0), point(9,3.0,4.5,110,28.5),
    point(11,5.9,7.7,90,30.3), point(13,8.0,10.4,78,30.7),
    point(15,10.0,13.0,75,30.1), point(16,10.5,13.7,75,29.7),
    point(18,6.0,8.0,85,28.4), point(21,3.2,5.0,115,27.0),
  ];

  const list: WeatherPreset[] = [
    { id:"calm", name:"Calm", city:"generic", date:"2026-06-21", hour:12, config:calm },
    preset("sunny","Sunny","generic","2026-06-21",13,
      {speed10Mps:2,gust10Mps:3,fromDeg:240,convectiveSigmaMps:0.25},
      {temperatureC:22,relativeHumidity:0.5}, {}, {cloudCover:0.15}),
    preset("cloudy","Cloudy","generic","2026-06-21",13,
      {speed10Mps:3.5,gust10Mps:5.5,fromDeg:250},
      {temperatureC:17,relativeHumidity:0.75}, {}, {cloudCover:0.9,visibilityM:15000}),
    preset("windy","Windy","generic","2026-06-21",15,
      {speed10Mps:9,gust10Mps:14,fromDeg:270},
      {temperatureC:15,relativeHumidity:0.6}, {}, {cloudCover:0.4}),
    preset("rain","Rain","generic","2026-06-21",14,
      {speed10Mps:4,gust10Mps:7,fromDeg:60},
      {temperatureC:15,relativeHumidity:0.92}, {rainMmH:5},
      {cloudCover:1,cloudBaseMslM:400,cloudThicknessM:900,visibilityM:4000,initialWetness:1}),
    preset("montreal-winter-snow","Montréal winter — snow","montreal","2026-01-15",10,
      {speed10Mps:5,gust10Mps:9,fromDeg:315,roughnessM:0.03},
      {referenceAltitudeMslM:ENVIRONMENT_LOCATIONS.montreal.origin.elevationM,temperatureC:-10,relativeHumidity:0.84},
      {snowWaterMmH:1},
      {cloudCover:0.95,cloudBaseMslM:500,cloudThicknessM:800,visibilityM:1500,initialSnowDepthM:0.25}),
    preset("montreal-winter-blizzard","Montréal winter — blizzard","montreal","2026-01-20",14,
      {speed10Mps:11,gust10Mps:17,fromDeg:315,roughnessM:0.03},
      {referenceAltitudeMslM:ENVIRONMENT_LOCATIONS.montreal.origin.elevationM,temperatureC:-15,relativeHumidity:0.9},
      {snowWaterMmH:2.5},
      {cloudCover:1,cloudBaseMslM:350,cloudThicknessM:1000,visibilityM:400,initialSnowDepthM:0.4}),
    preset("montreal-summer","Montréal summer","montreal","2026-07-15",15,
      {speed10Mps:3.6,gust10Mps:8.6,fromDeg:248,roughnessM:0.1,convectiveSigmaMps:0.45},
      {referenceAltitudeMslM:ENVIRONMENT_LOCATIONS.montreal.origin.elevationM,temperatureC:25.5,relativeHumidity:0.73}, {},
      {cloudCover:0.3,cloudBaseMslM:1200,visibilityM:25000}),
    preset("montreal-summer-rain","Montréal summer — rain","montreal","2026-07-15",16,
      {speed10Mps:5,gust10Mps:9,fromDeg:225,roughnessM:0.1},
      {referenceAltitudeMslM:ENVIRONMENT_LOCATIONS.montreal.origin.elevationM,temperatureC:21,relativeHumidity:0.92},
      {rainMmH:8},
      {cloudCover:1,cloudBaseMslM:600,cloudThicknessM:1000,visibilityM:3000,initialWetness:1}),
    preset("puerto-plata-trades","Puerto Plata — trade winds","puerto-plata","2026-07-15",15,
      {speed10Mps:5.1,gust10Mps:12.9,fromDeg:79,roughnessM:0.005,powerExponent:0.12,convectiveSigmaMps:0.25},
      {referenceAltitudeMslM:ENVIRONMENT_LOCATIONS["puerto-plata"].origin.elevationM,temperatureC:28.3,relativeHumidity:0.80}, {},
      {cloudCover:0.35,cloudBaseMslM:700,cloudThicknessM:600,visibilityM:30000}),
    preset("cabarete-trades","Cabarete — typical trades","cabarete","2026-07-15",15,
      {speed10Mps:5.1,gust10Mps:12.4,fromDeg:79,roughnessM:0.003,powerExponent:0.11,convectiveSigmaMps:0.2},
      {referenceAltitudeMslM:ENVIRONMENT_LOCATIONS.cabarete.origin.elevationM,temperatureC:28.7,relativeHumidity:0.78}, {},
      {cloudCover:0.3,cloudBaseMslM:750,cloudThicknessM:600,visibilityM:30000}),
    preset("cabarete-afternoon-thermal","Cabarete — strong afternoon thermal","cabarete","2026-07-15",15,
      {speed10Mps:10,gust10Mps:13,fromDeg:75,roughnessM:0.003,powerExponent:0.11,convectiveSigmaMps:0.4},
      {referenceAltitudeMslM:ENVIRONMENT_LOCATIONS.cabarete.origin.elevationM,temperatureC:30.1,relativeHumidity:0.77}, {},
      {cloudCover:0.25,cloudBaseMslM:750,cloudThicknessM:600,visibilityM:30000}),
    preset("puerto-plata-shower","Puerto Plata — tropical shower","puerto-plata","2026-11-15",14,
      {speed10Mps:4.5,gust10Mps:9,fromDeg:70,roughnessM:0.005,powerExponent:0.12},
      {referenceAltitudeMslM:ENVIRONMENT_LOCATIONS["puerto-plata"].origin.elevationM,temperatureC:26,relativeHumidity:0.92},
      {rainMmH:15},
      {cloudCover:0.85,cloudBaseMslM:450,cloudThicknessM:1500,visibilityM:1200,initialWetness:0.6}),
    preset("cabarete-shower","Cabarete — tropical shower","cabarete","2026-11-15",14,
      {speed10Mps:4.5,gust10Mps:9,fromDeg:75,roughnessM:0.003,powerExponent:0.11},
      {referenceAltitudeMslM:ENVIRONMENT_LOCATIONS.cabarete.origin.elevationM,temperatureC:26,relativeHumidity:0.92},
      {rainMmH:15},
      {cloudCover:0.85,cloudBaseMslM:450,cloudThicknessM:1500,visibilityM:1200,initialWetness:0.6}),
  ];
  for (const p of list) {
    if (p.id === "puerto-plata-trades") p.diurnal = pp.map(x => ({...x}));
    if (p.id === "cabarete-trades") p.diurnal = cab.map(x => ({...x}));
    if (p.id === "cabarete-afternoon-thermal") p.diurnal = cabStrong.map(x => ({...x}));
    if (p.id.endsWith("-shower")) p.shower = {periodS:300,durationS:90,rampS:10,peakRainMmH:15};
  }
  return list;
}

/** Resolve a preset at local time. Shower envelope is a deterministic function of simulation time. */
export function resolvePreset(p: WeatherPreset, hour = p.hour, timeS = 0): EnvironmentConfig {
  const c = structuredClone(p.config);
  const table = p.diurnal;
  if (table && table.length > 0) {
    const h = ((hour % 24) + 24) % 24;
    let i = table.length - 1;
    for (let j = 0; j < table.length; j++) {
      if (table[j]!.hour <= h) i = j;
    }
    const a = table[i]!;
    const b = table[(i + 1) % table.length]!;
    const ah = a.hour > h ? a.hour - 24 : a.hour;
    const bh = b.hour + ((i === table.length - 1) ? 24 : 0);
    const f = clamp((h-ah)/(bh-ah),0,1);
    const l = (x: number, y: number) => x + (y-x)*f;
    c.wind.speed10Mps = l(a.speed10Mps,b.speed10Mps);
    c.wind.gust10Mps = l(a.gust10Mps,b.gust10Mps);
    c.wind.fromDeg = (a.fromDeg + f*((((b.fromDeg-a.fromDeg)%360)+540)%360-180) + 360)%360;
    const t = l(a.temperatureC,b.temperatureC);
    c.atmosphere.temperatureC = t;
    c.atmosphere.pressurePa = pressureAt(c.atmosphere.referenceAltitudeMslM,t);
  }
  if (p.shower) {
    const sh = p.shower;
    const phase = ((timeS % sh.periodS)+sh.periodS)%sh.periodS;
    const env = phase >= sh.durationS ? 0 : clamp(Math.min(phase/sh.rampS,(sh.durationS-phase)/sh.rampS),0,1);
    const smooth = env*env*(3-2*env);
    c.precipitation.rainMmH = sh.peakRainMmH*smooth;
    c.visual.visibilityM = 15000+(p.config.visual.visibilityM-15000)*smooth;
    c.visual.cloudCover = 0.45+(p.config.visual.cloudCover-0.45)*smooth;
  }
  return c;
}


export type WeatherSource = "preset" | "custom" | "live";
export const DEFAULT_WEATHER_SOURCE: WeatherSource = "preset";
export const LIVE_WEATHER_ENABLED_BY_DEFAULT = false;

/**
 * Bind any preset or custom weather to the loaded location's fixed origin.
 * The preset's temperature describes its reference air; it is kept and the pressure is recomputed
 * at the location origin. Calm remains standard ISA at sea level, evaluated at the loaded altitude.
 */
export function configForLocation(config: EnvironmentConfig, location: EnvironmentLocation): EnvironmentConfig {
  const c = structuredClone(config);
  if (c.id === "calm") return c;
  const a = c.atmosphere;
  const z = location.origin.elevationM;
  if (a.referenceAltitudeMslM === z) return c;
  a.pressurePa = pressureAt(z, a.temperatureC);
  a.referenceAltitudeMslM = z;
  return c;
}

/** Resolve and bind in one call. Do not use this to change weather when a map falls back. */
export function resolvePresetForLocation(
  p: WeatherPreset, location: EnvironmentLocation, hour = p.hour, timeS = 0,
): EnvironmentConfig {
  return configForLocation(resolvePreset(p, hour, timeS), location);
}

/** Standard ISA conditions at the location origin, orthometric metres. */
export function isaAtLocation(location: EnvironmentLocation): { temperatureK: number; pressurePa: number; densityKgM3: number } {
  return sampleAtmosphere(location.origin.elevationM,
    { referenceAltitudeMslM: 0, temperatureC: 15, pressurePa: 101325, relativeHumidity: 0 },
    { temperatureK: 0, pressurePa: 0, densityKgM3: 0 });
}

/** Uniform calm ISA fixture equivalent to Physics CALM_ISA at every position. */
export function createNeutralTestConfig(): EnvironmentConfig {
  const c = createCalmConfig();
  c.atmosphere.uniform = true;
  return c;
}
