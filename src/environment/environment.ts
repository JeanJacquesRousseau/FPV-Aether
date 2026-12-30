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
import { PUERTO_PLATA_CALM_SUNNY } from "./releasePreset";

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
  transitionFrom?: EnvironmentConfig | null;
  transitionTo?: EnvironmentConfig | null;
  transitionStartS?: number;
  transitionDurationS?: number;
}

/**
 * One instance per aircraft. Physics calls sample(t, posNed) once at the start of each fixed step;
 * it advances to t and returns a reused object. step() and sampleInto() are optional helpers.
 * Rendering must use sampleInto() or sampleWind() only.
 */
export class EnvironmentModel implements EnvironmentProvider {
  readonly state: { timeS: number; seed: number; config: EnvironmentConfig; wetness: number; snowDepthM: number; addedMassFraction: number };

  /** Config the live weather is converging to, including a ramp that reset will snap to. */
  get appliedConfig(): EnvironmentConfig {
    return this.transitionTo ?? this.state.config;
  }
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
  private transitionFrom: EnvironmentConfig | null = null;
  private transitionTo: EnvironmentConfig | null = null;
  private transitionStartS = 0;
  private transitionDurationS = 0;
  private groundCacheN = Number.NaN;
  private groundCacheE = Number.NaN;
  private groundCacheH = 0;
  private windCacheValid = false;
  private windCacheX = 0;
  private windCacheY = 0;
  private windCacheZ = 0;
  private readonly windCache = vec3();
  private airCacheAlt = Number.NaN;
  private airCacheConfig: EnvironmentConfig["atmosphere"] | null = null;
  private heightSpeed = 0;
  private heightSpeedH = Number.NaN;
  private profileH = Number.NaN;
  private profileSpeed = Number.NaN;
  private profileFrom = Number.NaN;
  private profileRough = Number.NaN;
  private profileKind = "";
  private profilePower = Number.NaN;
  private profileVeer = Number.NaN;
  private precipCacheTemp = Number.NaN;
  private precipCacheConfig: EnvironmentConfig["precipitation"] | null = null;
  private drydenH = Number.NaN;
  private drydenW20 = Number.NaN;
  private drydenMul = Number.NaN;
  private drydenSigma = Number.NaN;
  private drydenScale = Number.NaN;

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
    if (this.transitionTo) s.config = this.transitionTo;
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
    this.transitionFrom = null;
    this.transitionTo = null;
    this.transitionDurationS = 0;
    this.windCacheValid = false;
  }

  setConfig(config: EnvironmentConfig, options?: { transitionS?: number }): void {
    const next = checkedConfig(config);
    const transitionS = options?.transitionS ?? 0;
    if (!(transitionS > 0)) {
      this.state.config = next;
      this.transitionFrom = null;
      this.transitionTo = null;
      this.transitionDurationS = 0;
      this.windCacheValid = false;
      return;
    }
    this.applyTransition();
    this.transitionFrom = structuredClone(this.state.config);
    this.transitionTo = next;
    this.transitionStartS = this.state.timeS;
    this.transitionDurationS = transitionS;
    this.windCacheValid = false;
    this.applyTransition();
  }

  private applyTransition(): void {
    if (!this.transitionFrom || !this.transitionTo || this.transitionDurationS <= 0) return;
    const progress = clamp((this.state.timeS - this.transitionStartS) / this.transitionDurationS, 0, 1);
    if (progress >= 1) {
      this.state.config = this.transitionTo;
      this.transitionFrom = null;
      this.transitionTo = null;
      this.transitionDurationS = 0;
      return;
    }
    this.state.config = blendConfig(this.transitionFrom, this.transitionTo, progress);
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
    this.shelter.setWorld(world);
    this.windCacheValid = false;
  }

  private groundAt(north: number, east: number): number {
    if (north === this.groundCacheN && east === this.groundCacheE) return this.groundCacheH;
    this.groundCacheN = north;
    this.groundCacheE = east;
    this.groundCacheH = groundElevation(this.shelter.world, north, east);
    return this.groundCacheH;
  }

  private agl(p: ReadonlyVec3): number {
    const w = this.shelter.world;
    return Math.max(0, w.origin.elevationM - p.z - this.groundAt(p.x, p.y));
  }

  sampleMeanWind(p: ReadonlyVec3, out: Vec3): Vec3 {
    const w = this.state.config.wind;
    const world = this.shelter.world;
    const alt = world.origin.elevationM - p.z;
    const h = Math.max(0, alt - this.groundAt(p.x, p.y));
    if (
      h !== this.profileH || w.speed10Mps !== this.profileSpeed || w.fromDeg !== this.profileFrom ||
      w.roughnessM !== this.profileRough || w.profile !== this.profileKind ||
      w.powerExponent !== this.profilePower || w.veeringDegAt300m !== this.profileVeer
    ) {
      windDirection(h, w, this.dir);
      this.heightSpeed = windSpeedAtHeight(h, w);
      this.profileH = h;
      this.profileSpeed = w.speed10Mps;
      this.profileFrom = w.fromDeg;
      this.profileRough = w.roughnessM;
      this.profileKind = w.profile;
      this.profilePower = w.powerExponent;
      this.profileVeer = w.veeringDegAt300m;
    }
    const speed = this.heightSpeed;
    this.heightSpeed = speed;
    this.heightSpeedH = h;
    const sh = this.shelter.sample(p.x, p.y, alt, this.dir.north, this.dir.east, speed, w.shelteringEnabled,
      w.profile === "uniform" || w.veeringDegAt300m === 0);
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
    const mul = w.turbulenceEnabled ? w.turbulenceMultiplier * shelterTurbulence : 0;
    const sigma = w.turbulenceEnabled ? w.convectiveSigmaMps : 0;
    if (
      h === this.drydenH && w20 === this.drydenW20 && mul === this.drydenMul &&
      sigma === this.drydenSigma && w.turbulenceLengthScale === this.drydenScale
    ) return;
    drydenParameters(h, w20, mul, sigma, w.turbulenceLengthScale, this.params);
    // Vertical fluctuations vanish at the ground.
    this.params.sigmaW *= smoothstep(0, 1, h);
    this.drydenH = h;
    this.drydenW20 = w20;
    this.drydenMul = mul;
    this.drydenSigma = sigma;
    this.drydenScale = w.turbulenceLengthScale;
  }

  step(p: ReadonlyVec3, velocityNed: ReadonlyVec3, dt: number): void {
    if (!Number.isFinite(dt) || dt < 0 || dt > 1) throw new RangeError("Environment dt must be in [0, 1] seconds.");
    if (dt === 0) return;
    this.applyTransition();
    const s = this.state;
    const c = s.config;
    this.sampleMeanWind(p, this.mean2);
    this.updateParameters(p, this.shelter.result.turbulenceMultiplier);
    const advection = Math.hypot(velocityNed.x - this.mean2.x, velocityNed.y - this.mean2.y, velocityNed.z - this.mean2.z);
    this.turb.evaluate(this.params, Math.max(1, advection), dt, true);
    this.advanceGust(dt);

    const rain = c.precipitation.rainMmH;
    const snow = c.precipitation.snowWaterMmH;
    const airAlt = this.shelter.world.origin.elevationM - p.z;
    if (airAlt !== this.airCacheAlt || c.atmosphere !== this.airCacheConfig) {
      sampleAtmosphere(airAlt, c.atmosphere, this.air);
      this.airCacheAlt = airAlt;
      this.airCacheConfig = c.atmosphere;
    }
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
    this.precipCacheTemp = this.air.temperatureK;
    this.precipCacheConfig = c.precipitation;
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
    this.applyTransition();
    this.composeWind(p, this.windCache);
    this.windCacheX = p.x;
    this.windCacheY = p.y;
    this.windCacheZ = p.z;
    this.windCacheValid = true;
    this.savePosition(p);
  }

  /** Combine the mean wind, gust, and turbulence already advanced for this step. */
  private composeWind(p: ReadonlyVec3, out: Vec3): Vec3 {
    const w = this.state.config.wind;
    const sh = this.shelter.result;
    const h = this.agl(p);
    const dn = this.dir.north, de = this.dir.east;
    const ratio = w.speed10Mps > 0 ? (h === this.heightSpeedH ? this.heightSpeed : windSpeedAtHeight(h, w)) / w.speed10Mps : 0;
    const g = this.gust;
    const envelope = g.active ? 0.5 * (1 - Math.cos(2 * Math.PI * g.elapsed / g.duration)) : 0;
    const gust = w.speed10Mps > 0
      ? 0.5 * Math.max(0, w.gust10Mps - w.speed10Mps) * g.amplitude * envelope * ratio * sh.horizontalFactor
      : 0;
    const u = gust + this.turb.u;
    const v = gust * g.lateral + this.turb.v;
    out.x = this.mean2.x + (dn * u - de * v) + 0;
    out.y = this.mean2.y + (de * u + dn * v) + 0;
    out.z = this.mean2.z - this.turb.w + 0;
    return out;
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
    this.sampleMeanWind(p, this.mean);
    const sh = this.shelter.result;
    this.updateParameters(p, sh.turbulenceMultiplier);
    this.turb.evaluate(this.params, 1, 0, false);

    this.mean2.x = this.mean.x;
    this.mean2.y = this.mean.y;
    this.mean2.z = this.mean.z;
    return this.composeWind(p, out);
  }

  sampleInto(p: ReadonlyVec3, out: EnvironmentSample): EnvironmentSample {
    if (this.windCacheValid && p.x === this.windCacheX && p.y === this.windCacheY && p.z === this.windCacheZ) {
      out.windNed.x = this.windCache.x;
      out.windNed.y = this.windCache.y;
      out.windNed.z = this.windCache.z;
    } else {
      this.writeWind(p, out.windNed);
      this.windCacheValid = false;
    }
    const world = this.shelter.world;
    const alt = world.origin.elevationM - p.z;
    if (alt !== this.airCacheAlt || this.state.config.atmosphere !== this.airCacheConfig) {
      sampleAtmosphere(alt, this.state.config.atmosphere, this.air);
      this.airCacheAlt = alt;
      this.airCacheConfig = this.state.config.atmosphere;
    }
    out.density =
      this.state.config.id === PUERTO_PLATA_CALM_SUNNY.id
        ? PUERTO_PLATA_CALM_SUNNY.atmosphere.densityKgM3
        : this.air.densityKgM3;
    out.densityRatio = out.density / RHO0;
    out.temperatureK = this.air.temperatureK;
    out.pressurePa = this.air.pressurePa;
    out.altitudeMslM = alt;
    out.aglM = this.agl(p);
    out.turbulenceMultiplier = this.shelter.result.turbulenceMultiplier;
    const pc = this.state.config.precipitation;
    if (out.temperatureK === this.precipCacheTemp && pc === this.precipCacheConfig && out.precipitation !== this.reusable.precipitation) {
      Object.assign(out.precipitation, this.reusable.precipitation);
    } else if (out.temperatureK !== this.precipCacheTemp || pc !== this.precipCacheConfig || out.precipitation !== this.reusable.precipitation) {
      precipitationFactors(pc, out.temperatureK, out.precipitation);
      this.precipCacheTemp = out.temperatureK;
      this.precipCacheConfig = pc;
    }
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
    try {
      return this.sampleClock(t, p);
    } catch (error) {
      // A clock gap must not escape into the render loop. Resync and keep flying.
      console.error("Environment sample failed; resyncing the environment clock.", error);
      if (Number.isFinite(t) && t >= 0) this.state.timeS = t;
      try {
        return this.sampleInto(p, this.reusable);
      } catch (recoveryError) {
        console.error("Environment sample recovery failed.", recoveryError);
        return this.reusable;
      }
    }
  }

  private sampleClock(t: number, p: Vec3): EnvironmentSample {
    if (!Number.isFinite(t) || t < 0) {
      console.error("Environment sample ignored an invalid simulation time.", t);
      return this.sampleInto(p, this.reusable);
    }
    if (t < this.state.timeS - 1e-6) {
      // Reset and respawn can move physics time backwards. Follow the new clock
      // instead of throwing into the caller.
      console.error("Environment clock resynced after simulation time moved backwards.");
      this.state.timeS = t;
      this.hasPrevious = false;
    }
    const delta = t - this.state.timeS;
    this.applyTransition();
    if (delta > 1e-9) {
      // step() rejects dt outside [0, 1]. A crash hold, pause, or hidden-tab gap
      // larger than that is advanced in 1 ms slices, the physics step.
      const slice = delta > 1 ? 0.001 : delta;
      let cursor = this.state.timeS;
      while (t - cursor > 1e-9) {
        const dt = Math.min(slice, t - cursor);
        if (this.hasPrevious) {
          this.velocity.x = (p.x - this.previous.x) / dt;
          this.velocity.y = (p.y - this.previous.y) / dt;
          this.velocity.z = (p.z - this.previous.z) / dt;
        } else {
          this.velocity.x = this.velocity.y = this.velocity.z = 0;
        }
        this.step(p, this.velocity, dt);
        cursor = this.state.timeS;
        this.savePosition(p);
      }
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
      transitionFrom: this.transitionFrom, transitionTo: this.transitionTo,
      transitionStartS: this.transitionStartS, transitionDurationS: this.transitionDurationS,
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
    this.transitionFrom = s.transitionFrom ?? null;
    this.transitionTo = s.transitionTo ?? null;
    this.transitionStartS = s.transitionStartS ?? 0;
    this.transitionDurationS = s.transitionDurationS ?? 0;
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  const delta = ((b - a + 540) % 360) - 180;
  return a + delta * t;
}

const FOG_EXTINCTION = 1.9776;

function smoothstep01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

function fogBeta(visibilityM: number): number {
  return FOG_EXTINCTION / Math.max(visibilityM, 1);
}

function blendConfig(from: EnvironmentConfig, to: EnvironmentConfig, t: number): EnvironmentConfig {
  const linear = clamp(t, 0, 1);
  const curved = smoothstep01(linear);
  const beta = lerp(fogBeta(from.visual.visibilityM), fogBeta(to.visual.visibilityM), curved);
  return {
    id: linear < 1 ? from.id : to.id,
    wind: {
      speed10Mps: lerp(from.wind.speed10Mps, to.wind.speed10Mps, curved),
      gust10Mps: lerp(from.wind.gust10Mps, to.wind.gust10Mps, curved),
      fromDeg: lerpAngle(from.wind.fromDeg, to.wind.fromDeg, curved),
      profile: linear < 1 ? from.wind.profile : to.wind.profile,
      roughnessM: lerp(from.wind.roughnessM, to.wind.roughnessM, curved),
      powerExponent: lerp(from.wind.powerExponent, to.wind.powerExponent, curved),
      veeringDegAt300m: lerp(from.wind.veeringDegAt300m, to.wind.veeringDegAt300m, curved),
      turbulenceEnabled: from.wind.turbulenceEnabled || to.wind.turbulenceEnabled,
      turbulenceMultiplier: lerp(
        from.wind.turbulenceEnabled ? from.wind.turbulenceMultiplier : 0,
        to.wind.turbulenceEnabled ? to.wind.turbulenceMultiplier : 0,
        curved,
      ),
      convectiveSigmaMps: lerp(from.wind.convectiveSigmaMps, to.wind.convectiveSigmaMps, curved),
      turbulenceLengthScale: lerp(from.wind.turbulenceLengthScale, to.wind.turbulenceLengthScale, curved),
      shelteringEnabled: from.wind.shelteringEnabled || to.wind.shelteringEnabled,
    },
    atmosphere: {
      referenceAltitudeMslM: lerp(from.atmosphere.referenceAltitudeMslM, to.atmosphere.referenceAltitudeMslM, linear),
      temperatureC: lerp(from.atmosphere.temperatureC, to.atmosphere.temperatureC, linear),
      pressurePa: lerp(from.atmosphere.pressurePa, to.atmosphere.pressurePa, linear),
      relativeHumidity: lerp(from.atmosphere.relativeHumidity, to.atmosphere.relativeHumidity, linear),
      uniform: linear < 1 ? from.atmosphere.uniform : to.atmosphere.uniform,
    },
    precipitation: {
      rainMmH: lerp(from.precipitation.rainMmH, to.precipitation.rainMmH, linear),
      snowWaterMmH: lerp(from.precipitation.snowWaterMmH, to.precipitation.snowWaterMmH, linear),
      icingAndBuildupEnabled: linear < 1 ? from.precipitation.icingAndBuildupEnabled : to.precipitation.icingAndBuildupEnabled,
    },
    visual: {
      cloudCover: lerp(from.visual.cloudCover, to.visual.cloudCover, curved),
      cloudBaseMslM: lerp(from.visual.cloudBaseMslM, to.visual.cloudBaseMslM, curved),
      cloudThicknessM: lerp(from.visual.cloudThicknessM, to.visual.cloudThicknessM, curved),
      visibilityM: FOG_EXTINCTION / Math.max(beta, 1e-9),
      initialWetness: lerp(from.visual.initialWetness, to.visual.initialWetness, linear),
      initialSnowDepthM: lerp(from.visual.initialSnowDepthM, to.visual.initialSnowDepthM, linear),
    },
  };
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
