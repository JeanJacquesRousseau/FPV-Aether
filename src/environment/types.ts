/** Simulation frame: local NED anchored at LocationDefinition.origin. +X north, +Y east, +Z down, metres.
 * Body axes are FRD. Only the renderer converts to Three.js. SI units unless named otherwise. */
export interface Vec3 { x: number; y: number; z: number; }
export type ReadonlyVec3 = Readonly<Vec3>;
export type NedVec3 = Vec3;

export interface CoordinateFrame {
  readonly world: "NED";
  readonly body: "FRD";
  readonly anchor: "origin";
}
export const NED_FRAME: CoordinateFrame = Object.freeze({ world: "NED", body: "FRD", anchor: "origin" });

export interface LocationOrigin {
  readonly lat: number | null;
  readonly lon: number | null;
  /** Orthometric terrain elevation at the fixed origin, metres MSL. */
  readonly elevationM: number;
}
export interface EnvironmentLocation {
  readonly id: string;
  readonly origin: LocationOrigin;
  readonly frame?: CoordinateFrame;
}
export type QualityTier = "low" | "medium" | "high";

export interface WindConfig {
  /** Mean wind at 10 m above bare terrain, m/s. */
  speed10Mps: number;
  /** Expected peak wind at 10 m AGL, m/s; not the excess over the mean. */
  gust10Mps: number;
  /** Direction the wind comes FROM, degrees true, clockwise from north. */
  fromDeg: number;
  profile: "log" | "power" | "uniform";
  roughnessM: number;
  powerExponent: number;
  /** Clockwise veering between 10 m and 300 m AGL, degrees. */
  veeringDegAt300m: number;
  turbulenceEnabled: boolean;
  turbulenceMultiplier: number;
  /** Additional convective turbulence sigma, m/s. */
  convectiveSigmaMps: number;
  /** 1 = MIL-F-8785C; < 1 shortens scales for small low-altitude multirotors. */
  turbulenceLengthScale: number;
  shelteringEnabled: boolean;
}

export interface AtmosphereConfig {
  /** Local 2 m air temperature and station pressure are defined at this altitude. */
  referenceAltitudeMslM: number;
  temperatureC: number;
  pressurePa: number;
  /** Fraction 0..1. */
  relativeHumidity: number;
  /** Keep the reference atmosphere constant at every altitude. Opt-in test fixture for CALM_ISA identity. */
  uniform?: boolean;
}

export interface PrecipitationConfig {
  rainMmH: number;
  /** Snow water equivalent, mm water / hour. Approximate fresh snow: 1 mm water = 1 cm snow. */
  snowWaterMmH: number;
  /** Opt-in icing and wet-snow buildup. Omitted or false keeps thrustMultiplier exactly 1. */
  icingAndBuildupEnabled?: boolean;
}

export interface VisualWeatherConfig {
  /** Fraction 0..1. */
  cloudCover: number;
  cloudBaseMslM: number;
  cloudThicknessM: number;
  visibilityM: number;
  initialWetness: number;
  /** Initial actual snow depth, metres. */
  initialSnowDepthM: number;
}

export interface EnvironmentConfig {
  id: string;
  wind: WindConfig;
  atmosphere: AtmosphereConfig;
  precipitation: PrecipitationConfig;
  visual: VisualWeatherConfig;
}

export const CHUNK_SIZE_M = 512;
export type DataQuality = "open" | "unknown";
/** "open": coverage is known (an empty building list really means open ground). "unknown": missing or sparse data. */
export interface HorizontalPoint { readonly north: number; readonly east: number; }

/** Oriented building approximation in local NED. */
export interface BuildingProxy {
  readonly id: string;
  readonly centerNorth: number;
  readonly centerEast: number;
  /** Orthometric metres MSL. */
  readonly baseElevationM: number;
  readonly topElevationM: number;
  readonly halfLengthM: number;
  readonly halfWidthM: number;
  /** Bearing of the length axis, degrees true, clockwise from north. */
  readonly headingDeg: number;
  /** Optional precomputed [cos(headingDeg), sin(headingDeg), headingDeg], filled when map chunks are loaded. */
  readonly axis?: readonly [number, number, number];
  readonly roofType?: string;
  readonly sourceId?: string;
  readonly source?: "building" | "landmark";
}

export interface EnvironmentWorld {
  /** Fixed per location. altitudeM = origin.elevationM - position.z. */
  readonly origin: LocationOrigin;
  readonly frame?: CoordinateFrame;
  readonly locationId?: string;
  /** Highest ground, water or roof surface as NED Down; null if collision data is not loaded. */
  getGroundDown?(north: number, east: number): number | null;
  /** Bare terrain, orthometric metres MSL, excluding buildings. O(1), cached. NaN if unavailable. */
  getTerrainElevationM?(north: number, east: number): number;
  /** Water surface orthometric metres MSL; null if this point is not water or water data are absent. */
  getWaterSurfaceElevationM?(north: number, east: number): number | null;
  /** Calls visitor for buildings whose influence may reach this point. Use a spatial index. */
  forEachNearbyBuilding?(north: number, east: number, visitor: (building: BuildingProxy) => void): void;
  /** Optional direct access to the same ordered candidate list, without a callback per building. */
  getNearbyBuildings?(north: number, east: number): readonly BuildingProxy[];
  /** Increment whenever map data changes. Providers exposing this permit caching across samples. */
  readonly revision?: number;
  getDataQuality?(north: number, east: number): EnvironmentDataQuality | null;
}

export type EnvironmentDataQuality = "open" | "unknown";

export interface AtmosphereSample {
  temperatureK: number;
  pressurePa: number;
  densityKgM3: number;
}

export interface PrecipitationFactors {
  /** Multiplier on aerodynamic drag; exactly 1 when dry. */
  dragMultiplier: number;
  /** Multiplier on thrust and aerodynamic motor torque; 1 unless icing/buildup. */
  thrustMultiplier: number;
  rainWaterContentKgM3: number;
  snowWaterContentKgM3: number;
  /** Equilibrium accumulated water/snow as a fraction of aircraft dry mass. */
  targetAddedMassFraction: number;
}

export interface BatteryFactors {
  capacityMultiplier: number;
  resistanceMultiplier: number;
}

export interface ShelterSample {
  /** Multiplier for horizontal wind. */
  horizontalFactor: number;
  upwardMps: number;
  turbulenceMultiplier: number;
}

/** Wind-dependent cooling inputs. FPV Physics owns the battery cell temperature. */
export interface ThermalEnvironment {
  ambientTemperatureC: number;
  /** Heat-transfer conductance of the reference 6S 1500 mAh pack, W/K. */
  referenceCoolingWPerK: number;
  /** Multiply by the reference 3 W/K; 1 at 5 m/s relative airflow. */
  coolingMultiplier: number;
}

/** Combined sample in local NED. Structurally assignable to FPV Physics' EnvironmentSample. */
export interface EnvironmentSample {
  windNed: Vec3;
  density: number;
  temperatureK: number;
  pressurePa: number;
  densityRatio: number;
  aglM: number;
  altitudeMslM: number;
  turbulenceMultiplier: number;
  precipitation: PrecipitationFactors;
  thermal: ThermalEnvironment;
  dataQuality: EnvironmentDataQuality;
}

export type PhysicsEnvironmentSample = EnvironmentSample;

/** Compatible with /workspace/fpv-sim/physics/src/environment.ts. */
export interface PhysicsEnvironment {
  sample(t: number, posNed: Vec3): PhysicsEnvironmentSample;
  reset?(seed?: number): void;
  airDensity?(altitudeMslM: number): number;
}

export interface WindField {
  /** Read-only. t must equal the current environment time. Writes into out. */
  sampleWind(position: ReadonlyVec3, t: number, out: Vec3): Vec3;
  /** Read-only mean wind, including profile, terrain and buildings; excludes gusts/turbulence. */
  sampleMeanWind(position: ReadonlyVec3, out: Vec3): Vec3;
}

export interface EnvironmentState {
  readonly timeS: number;
  readonly seed: number;
  readonly config: Readonly<EnvironmentConfig>;
  wetness: number;
  snowDepthM: number;
  addedMassFraction: number;
}

export interface EnvironmentProvider extends WindField {
  readonly state: Readonly<EnvironmentState>;
  /** Start a new deterministic flight at simulation time 0. */
  reset(seed?: number): void;
  /** Advance to time t if needed and return the combined local NED sample. */
  sample(t: number, position: Vec3): EnvironmentSample;
  /** Change weather between fixed steps without resetting elapsed time or turbulence. */
  setConfig(config: EnvironmentConfig, options?: { transitionS?: number }): void;
  /** Explicit owner-driven advance. Call once before integrating each physics step. */
  step(position: ReadonlyVec3, velocity: ReadonlyVec3, dt: number): void;
  /** Read-only combined sample at the current time. */
  sampleInto(position: ReadonlyVec3, out: EnvironmentSample): EnvironmentSample;
  airDensity(altitudeMslM: number): number;
  atmosphere(altitudeMslM: number, out: AtmosphereSample): AtmosphereSample;
}

/** Quick-card ids shown in the weather selector. `snow` binds to the Montréal winter snow preset. */
export type WeatherPresetId = "calm" | "windy" | "cloudy" | "sunny" | "rain" | "snow";

/**
 * Physics boundary. Called once at the start of each 1 ms step.
 * Deterministic for replay: same seed, time and position give the same sample.
 * Wind is air velocity in local NED; physics uses relative wind `v - windNed`.
 */
export interface Environment {
  sample(t: number, posNed: Vec3): EnvironmentSample;
  reset?(seed?: number): void;
  airDensity?(altitudeMslM: number): number;
}

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export function smoothstep(lo: number, hi: number, x: number): number {
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
}

export function createEnvironmentSample(): EnvironmentSample {
  return {
    windNed: vec3(),
    density: 1.225,
    temperatureK: 288.15,
    pressurePa: 101325,
    densityRatio: 1,
    aglM: 0,
    altitudeMslM: 0,
    turbulenceMultiplier: 1,
    precipitation: {
      dragMultiplier: 1,
      thrustMultiplier: 1,
      rainWaterContentKgM3: 0,
      snowWaterContentKgM3: 0,
      targetAddedMassFraction: 0,
    },
    thermal: { ambientTemperatureC: 15, referenceCoolingWPerK: 3, coolingMultiplier: 1 },
    dataQuality: "unknown",
  };
}
