import {
  ISA_ATMOSPHERE, MAX_BUILDUP_THRUST_LOSS, RHO0, buildupTarget, coolingFactors, precipitationFactors, sampleAtmosphere,
} from "./atmosphere";
import { SeededRandom, type RandomSnapshot } from "./random";
import { ShelterModel } from "./shelter";
import { DrydenTurbulence, createDrydenParameters, drydenParameters, type DrydenSnapshot } from "./turbulence";
import {
  clamp, createEnvironmentSample, smoothstep, vec3,
  type AtmosphereSample, type EnvironmentConfig, type EnvironmentProvider,
  type EnvironmentSample, type EnvironmentWorld, type PhysicsEnvironment,
  type PhysicsEnvironmentSample,
  type ReadonlyVec3, type Vec3,
} from "./types";
import { windDirection, windSpeedAtHeight } from "./windProfile";

export const FLAT_ENVIRONMENT_WORLD: EnvironmentWorld = {
  origin: { lat: null, lon: null, elevationM: 0 },
};

export function createCalmConfig(): EnvironmentConfig {
  return {
    id: "calm",
    wind: {
      speed10Mps: 0, gust10Mps: 0, fromDeg: 0, profile: "uniform",
      roughnessM: 0.03, powerExponent: 0.14, veeringDegAt300m: 0,
      turbulenceEnabled: false, turbulenceMultiplier: 1, convectiveSigmaMps: 0,
      turbulenceLengthScale: 0.75, shelteringEnabled: true,
    },
    atmosphere: { ...ISA_ATMOSPHERE },
    precipitation: { rainMmH: 0, snowWaterMmH: 0 },
    visual: {
      cloudCover: 0.1, cloudBaseMslM: 1000, cloudThicknessM: 400,
      visibilityM: 30000, initialWetness: 0, initialSnowDepthM: 0,
    },
  };
}

function checkedConfig(c: EnvironmentConfig): EnvironmentConfig {
  const values: number[] = [];
  for (const group of [c.wind, c.atmosphere, c.precipitation, c.visual]) {
    for (const v of Object.values(group)) if (typeof v === "number") values.push(v);
  }
  if (!values.every(Number.isFinite)) throw new RangeError("Environment values must be finite.");
  const w = c.wind;
  if (w.speed10Mps < 0 || w.gust10Mps < 0 || w.roughnessM <= 0 || w.roughnessM >= 2 ||
      w.powerExponent < 0 || w.turbulenceMultiplier < 0 || w.convectiveSigmaMps < 0 ||
      w.turbulenceLengthScale <= 0) throw new RangeError("Invalid wind configuration.");
  if (c.atmosphere.pressurePa <= 0 || c.atmosphere.temperatureC < -90 ||
      c.atmosphere.temperatureC > 60 || c.atmosphere.relativeHumidity < 0 ||
      c.atmosphere.relativeHumidity > 1) throw new RangeError("Invalid atmosphere configuration.");
  if (c.precipitation.rainMmH < 0 || c.precipitation.snowWaterMmH < 0)
    throw new RangeError("Precipitation cannot be negative.");
  return structuredClone(c);
}

export interface EnvironmentSnapshot {
  config: EnvironmentConfig;
  seed: number;
  timeS: number;
  wetness: number;
  snowDepthM: number;
  addedMassFraction: number;
  buildup: number;
  turbulence: DrydenSnapshot;
  gustRandom: RandomSnapshot;
  gust: {
    active: boolean; elapsed: number; duration: number; wait: number;
    amplitude: number; lateral: number;
  };
  previous: Vec3;
  velocity: Vec3;
  hasPrevious: boolean;
}

/**
 * One instance per aircraft. Physics calls sample(t, posNed) once at the start of each fixed step;
 * it advances to t and returns a reused object. step() and sampleInto() are optional helpers.
 * Rendering must use sampleInto() or sampleWind() only.
 */
export class EnvironmentModel implements EnvironmentProvider {
  readonly state: { timeS: number; seed: number; config: EnvironmentConfig; wetness: number; snowDepthM: number; addedMassFraction: number };
  private turb: DrydenTurbulence;
  private gustRng: SeededRandom;
  private readonly shelter: ShelterModel;
  private readonly params = createDrydenParameters();
  private readonly dir = { north: 0, east: 0 };
  private readonly mean = vec3();
  private readonly mean2 = vec3();
  private readonly air: AtmosphereSample = { temperatureK: 288.15, pressurePa: 101325, densityKgM3: RHO0 };
  private readonly reusable = createEnvironmentSample();
  private readonly velocity = vec3();
  private readonly previous = vec3();
  private hasPrevious = false;
  private buildup = 0;
  private gust = { active: false, elapsed: 0, duration: 3, wait: 3, amplitude: 0, lateral: 0 };

  constructor(config: EnvironmentConfig = createCalmConfig(), readonly world: EnvironmentWorld = FLAT_ENVIRONMENT_WORLD, seed = 1) {
    this.validateWorld(world);
    this.state = { timeS: 0, seed: seed >>> 0, config: checkedConfig(config), wetness: 0, snowDepthM: 0, addedMassFraction: 0 };
    this.turb = new DrydenTurbulence((seed >>> 0) ^ 0x9e3779b9);
    this.gustRng = new SeededRandom((seed >>> 0) ^ 0x85ebca6b);
    this.shelter = new ShelterModel(world);
    this.reset(seed);
  }

  reset(seed: number = this.state.seed): void {
    const s = this.state;
    s.seed = seed >>> 0;
    s.timeS = 0;
    s.wetness = clamp(s.config.visual.initialWetness, 0, 1);
    s.snowDepthM = Math.max(0, s.config.visual.initialSnowDepthM);
    s.addedMassFraction = 0;
    this.buildup = 0;
    this.turb.reset(s.seed ^ 0x9e3779b9);
    this.gustRng = new SeededRandom(s.seed ^ 0x85ebca6b);
    this.gust = { active: false, elapsed: 0, duration: 3, wait: 2 + 3 * this.gustRng.next(), amplitude: 0, lateral: 0 };
    this.hasPrevious = false;
    this.velocity.x = this.velocity.y = this.velocity.z = 0;
  }

  setConfig(config: EnvironmentConfig): void {
    this.state.config = checkedConfig(config);
  }

  private validateWorld(world: EnvironmentWorld): void {
    const f = world.frame;
    if (f && (f.world !== "NED" || f.body !== "FRD" || f.anchor !== "origin"))
      throw new RangeError("Environment world must use local NED anchored at the location origin, with FRD body axes.");
    if (!Number.isFinite(world.origin.elevationM)) throw new RangeError("Invalid origin elevation.");
  }

  /** Replace the map provider. Reset the flight after changing maps. */
  setWorld(world: EnvironmentWorld): void {
    this.validateWorld(world);
    this.shelter.world = world;
  }

  private agl(p: ReadonlyVec3): number {
    const w = this.shelter.world;
    return Math.max(0, w.origin.elevationM - p.z - groundElevation(w, p.x, p.y));
  }

  sampleMeanWind(p: ReadonlyVec3, out: Vec3): Vec3 {
    const w = this.state.config.wind;
    const world = this.shelter.world;
    const alt = world.origin.elevationM - p.z;
    const h = Math.max(0, alt - groundElevation(world, p.x, p.y));
    windDirection(h, w, this.dir);
    const speed = windSpeedAtHeight(h, w);
    const sh = this.shelter.sample(p.x, p.y, alt, this.dir.north, this.dir.east, speed, w.shelteringEnabled);
    const hs = speed * sh.horizontalFactor;
    out.x = this.dir.north * hs + 0;
    out.y = this.dir.east * hs + 0;
    out.z = 0 - sh.upwardMps;
    return out;
  }

  private updateParameters(p: ReadonlyVec3, shelterTurbulence: number): void {
    const w = this.state.config.wind;
    const h = this.agl(p);
    const w20 = windSpeedAtHeight(20 * 0.3048, w);
    drydenParameters(
      h, w20,
      w.turbulenceEnabled ? w.turbulenceMultiplier * shelterTurbulence : 0,
      w.turbulenceEnabled ? w.convectiveSigmaMps : 0,
      w.turbulenceLengthScale, this.params,
    );
    // Vertical fluctuations vanish at the ground.
    this.params.sigmaW *= smoothstep(0, 1, h);
  }

  step(p: ReadonlyVec3, velocityNed: ReadonlyVec3, dt: number): void {
    if (!Number.isFinite(dt) || dt < 0 || dt > 1) throw new RangeError("Environment dt must be in [0, 1] seconds.");
    if (dt === 0) return;
    const s = this.state;
    const c = s.config;
    this.sampleMeanWind(p, this.mean2);
    this.updateParameters(p, this.shelter.result.turbulenceMultiplier);
    const advection = Math.hypot(velocityNed.x - this.mean2.x, velocityNed.y - this.mean2.y, velocityNed.z - this.mean2.z);
    this.turb.evaluate(this.params, Math.max(1, advection), dt, true);
    this.advanceGust(dt);

    const rain = c.precipitation.rainMmH;
    const snow = c.precipitation.snowWaterMmH;
    sampleAtmosphere(this.shelter.world.origin.elevationM - p.z, c.atmosphere, this.air);
    const tc = this.air.temperatureK - 273.15;
    const melt = s.snowDepthM > 0 && tc > 0 ? Math.min(s.snowDepthM, 0.000001 * tc * dt) : 0;
    s.snowDepthM = clamp(s.snowDepthM + snow / 360000 * dt - melt, 0, 3);

    const wetting = (rain + (tc > 0 ? snow : 0)) / 120;
    const drying = (1 / 900) * (1 + 0.1 * c.wind.speed10Mps) *
      (1 - 0.5 * c.atmosphere.relativeHumidity) * (tc > 0 ? 1 + 0.03 * tc : 0.2);
    const rates = wetting + drying;
    const target = rates > 0 ? wetting / rates : 0;
    s.wetness = clamp(target + (s.wetness - target) * Math.exp(-rates * dt), 0, 1);

    const pf = precipitationFactors(c.precipitation, this.air.temperatureK, this.reusable.precipitation);
    const tau = pf.targetAddedMassFraction > s.addedMassFraction ? 120 : 300;
    s.addedMassFraction = pf.targetAddedMassFraction +
      (s.addedMassFraction - pf.targetAddedMassFraction) * Math.exp(-dt / tau);
    if (c.precipitation.icingAndBuildupEnabled === true) {
      const target = buildupTarget(rain, snow, tc);
      const buildTau = target > this.buildup ? 120 : 300;
      this.buildup = target + (this.buildup - target) * Math.exp(-dt / buildTau);
    } else {
      this.buildup = 0;
    }
    s.timeS += dt;
    this.savePosition(p);
  }

  private advanceGust(dt: number): void {
    let remaining = dt;
    const g = this.gust;
    while (remaining > 1e-12) {
      if (!g.active) {
        if (remaining < g.wait) { g.wait -= remaining; return; }
        remaining -= g.wait;
        g.active = true;
        g.elapsed = 0;
        g.duration = 2 + 3 * this.gustRng.next();
        g.amplitude = 0.6 + 0.4 * this.gustRng.next();
        g.lateral = 0.3 * (this.gustRng.next() * 2 - 1);
      } else {
        const left = g.duration - g.elapsed;
        if (remaining < left) { g.elapsed += remaining; return; }
        remaining -= left;
        g.active = false;
        g.elapsed = 0;
        g.wait = 3 + 6 * this.gustRng.next();
      }
    }
  }

  sampleWind(p: ReadonlyVec3, t: number, out: Vec3): Vec3 {
    if (Math.abs(t - this.state.timeS) > 1e-6)
      throw new RangeError("sampleWind is read-only; advance the environment to the requested time first.");
    return this.writeWind(p, out);
  }

  private writeWind(p: ReadonlyVec3, out: Vec3): Vec3 {
    const w = this.state.config.wind;
    this.sampleMeanWind(p, this.mean);
    const sh = this.shelter.result;
    this.updateParameters(p, sh.turbulenceMultiplier);
    this.turb.evaluate(this.params, 1, 0, false);

    const h = this.agl(p);
    const dn = this.dir.north, de = this.dir.east;
    const ratio = w.speed10Mps > 0 ? windSpeedAtHeight(h, w) / w.speed10Mps : 0;
    const g = this.gust;
    const envelope = g.active ? 0.5 * (1 - Math.cos(2 * Math.PI * g.elapsed / g.duration)) : 0;
    const gust = w.speed10Mps > 0
      ? 0.5 * Math.max(0, w.gust10Mps - w.speed10Mps) * g.amplitude * envelope * ratio * sh.horizontalFactor
      : 0;
    const u = gust + this.turb.u;
    const v = gust * g.lateral + this.turb.v;
    out.x = this.mean.x + (dn * u - de * v) + 0;
    out.y = this.mean.y + (de * u + dn * v) + 0;
    out.z = this.mean.z - this.turb.w + 0;
    return out;
  }

  sampleInto(p: ReadonlyVec3, out: EnvironmentSample): EnvironmentSample {
    this.writeWind(p, out.windNed);
    const world = this.shelter.world;
    const alt = world.origin.elevationM - p.z;
    sampleAtmosphere(alt, this.state.config.atmosphere, this.air);
    out.density = this.air.densityKgM3;
    out.densityRatio = out.density / RHO0;
    out.temperatureK = this.air.temperatureK;
    out.pressurePa = this.air.pressurePa;
    out.altitudeMslM = alt;
    out.aglM = this.agl(p);
    out.turbulenceMultiplier = this.shelter.result.turbulenceMultiplier;
    const pc = this.state.config.precipitation;
    precipitationFactors(pc, out.temperatureK, out.precipitation);
    out.precipitation.thrustMultiplier = pc.icingAndBuildupEnabled === true
      ? 1 - MAX_BUILDUP_THRUST_LOSS * clamp(this.buildup, 0, 1)
      : 1;
    const vx = this.hasPrevious ? this.velocity.x : 0;
    const vy = this.hasPrevious ? this.velocity.y : 0;
    const vz = this.hasPrevious ? this.velocity.z : 0;
    coolingFactors(Math.hypot(vx - out.windNed.x, vy - out.windNed.y, vz - out.windNed.z), out.temperatureK, out.thermal);
    out.dataQuality = world.getDataQuality?.(p.x, p.y) ?? "unknown";
    return out;
  }

  /**
   * Adapter for existing FPV Physics: calls advance automatically to simulation time t.
   * Returns a reused object. Consume immediately; do not retain or mutate it.
   * Reset the environment whenever physics resets.
   */
  sample(t: number, p: Vec3): EnvironmentSample {
    if (!Number.isFinite(t) || t < 0) throw new RangeError("Invalid simulation time.");
    const delta = t - this.state.timeS;
    if (delta < -1e-6) throw new RangeError("Simulation time moved backwards; reset the environment.");
    if (delta > 1e-9) {
      if (this.hasPrevious) {
        this.velocity.x = (p.x - this.previous.x) / delta;
        this.velocity.y = (p.y - this.previous.y) / delta;
        this.velocity.z = (p.z - this.previous.z) / delta;
      } else {
        this.velocity.x = this.velocity.y = this.velocity.z = 0;
      }
      this.step(p, this.velocity, delta);
      this.state.timeS = t;
    }
    if (!this.hasPrevious) {
      this.velocity.x = this.velocity.y = this.velocity.z = 0;
      this.savePosition(p);
    }
    return this.sampleInto(p, this.reusable);
  }

  atmosphere(altitudeMslM: number, out: AtmosphereSample): AtmosphereSample {
    return sampleAtmosphere(altitudeMslM, this.state.config.atmosphere, out);
  }

  airDensity(altitudeMslM: number): number {
    return this.atmosphere(altitudeMslM, this.air).densityKgM3;
  }

  private savePosition(p: ReadonlyVec3): void {
    this.previous.x = p.x; this.previous.y = p.y; this.previous.z = p.z;
    this.hasPrevious = true;
  }

  snapshot(): EnvironmentSnapshot {
    return structuredClone({
      config: this.state.config, seed: this.state.seed, timeS: this.state.timeS,
      wetness: this.state.wetness, snowDepthM: this.state.snowDepthM,
      addedMassFraction: this.state.addedMassFraction,
      buildup: this.buildup,
      turbulence: this.turb.snapshot(), gustRandom: this.gustRng.snapshot(),
      gust: this.gust, previous: this.previous, velocity: this.velocity, hasPrevious: this.hasPrevious,
    });
  }

  restore(snap: EnvironmentSnapshot): void {
    const s = structuredClone(snap);
    this.state.config = s.config;
    this.state.seed = s.seed;
    this.state.timeS = s.timeS;
    this.state.wetness = s.wetness;
    this.state.snowDepthM = s.snowDepthM;
    this.state.addedMassFraction = s.addedMassFraction;
    this.buildup = s.buildup;
    this.turb.restore(s.turbulence);
    this.gustRng.restore(s.gustRandom);
    this.gust = s.gust;
    this.previous.x = s.previous.x; this.previous.y = s.previous.y; this.previous.z = s.previous.z;
    this.velocity.x = s.velocity.x; this.velocity.y = s.velocity.y; this.velocity.z = s.velocity.z;
    this.hasPrevious = s.hasPrevious;
  }
}


/**
 * Surface used for wind AGL, orthometric metres MSL.
 * Prefer bare terrain so that roofs do not change the wind profile; water surfaces replace lower terrain.
 * If bare terrain is unavailable, fall back to getGroundDown(); otherwise use the origin elevation.
 */
export function groundElevation(w: EnvironmentWorld, north: number, east: number): number {
  let h = w.getTerrainElevationM ? w.getTerrainElevationM(north, east) : NaN;
  const water = w.getWaterSurfaceElevationM ? w.getWaterSurfaceElevationM(north, east) : null;
  if (water !== null && Number.isFinite(water)) {
    h = Number.isFinite(h) ? Math.max(h, water) : water;
    return h;
  }
  if (Number.isFinite(h)) return h;
  if (w.getGroundDown) {
    const down = w.getGroundDown(north, east);
    if (down !== null && Number.isFinite(down)) return w.origin.elevationM - down;
  }
  return w.origin.elevationM;
}

/** Height of the aircraft above the surface returned by getGroundDown(north, east), or null if not loaded. */
export function heightAboveGround(w: EnvironmentWorld, p: ReadonlyVec3): number | null {
  const down = w.getGroundDown?.(p.x, p.y) ?? null;
  return down === null ? null : down - p.z;
}

/** Thin pass-through retained for FPV Physics. Both the environment and Physics use local NED. */
export class NedEnvironmentAdapter implements PhysicsEnvironment {
  constructor(readonly model: EnvironmentModel) {}

  sample(t: number, posNed: Vec3): PhysicsEnvironmentSample {
    return this.model.sample(t, posNed);
  }

  reset(seed?: number): void { this.model.reset(seed); }
  airDensity(altitudeMslM: number): number { return this.model.airDensity(altitudeMslM); }
}
