/**
 * Deterministic DJI FPV radio-link model.
 * Log-distance path loss, obstruction march, short filter, and hysteresis.
 * Lives in the sim layer so tests can drive it without the renderer.
 */
import type { CollisionWorld, Vec3 } from "../physics/types";
import { groundDownAt } from "../physics/types";

export type RadioRegion = "CE" | "FCC";

/** DJI FPV User Manual specs: 6 km CE / 10 km FCC, unobstructed. */
export const DJI_FPV_RANGE_M: Record<RadioRegion, number> = {
  CE: 6000,
  FCC: 10000,
};

export const PILOT_ANTENNA_AGL_M = 1.5;
export const LINK_LOSS_QUALITY = 0.08;
export const LINK_RESTORE_QUALITY = 0.18;
export const LINK_WEAK_QUALITY = 0.4;
export const LINK_FILTER_TAU_S = 0.22;
export const PATH_LOSS_EXPONENT = 2.05;
/** Extra log-distance loss past the published range that drives quality from full to lost. */
export const POST_RANGE_FADE_DB = 4.2;
export const OBSTRUCTION_LOSS = 0.16;
export const FRESNEL_SOFT_LOSS = 0.07;
export const LOW_ALTITUDE_BLOCK_LOSS = 0.12;
const CARRIER_HZ = 5.8e9;
const C_MPS = 299_792_458;
const MAX_OBSTRUCTION_MARCH = 12;

export interface LinkQualitySample {
  quality: number;
  rawQuality: number;
  bars: number;
  videoBars: number;
  videoQuality: number;
  lost: boolean;
  weak: boolean;
  distanceM: number;
  obstructions: number;
  blocker: string | null;
  region: RadioRegion;
}

export interface LinkQualityInput {
  craft: Vec3;
  home: Vec3;
  region: RadioRegion;
  world?: CollisionWorld | null;
  dt: number;
  /** Test override in 0..1. When set, path loss and raycasts are skipped. */
  forcedQuality?: number | null;
  forcedVideoQuality?: number | null;
  pilot?: Vec3 | null;
}

export function pathLossDb(distanceM: number, exponent = PATH_LOSS_EXPONENT): number {
  const d = Math.max(1, distanceM);
  return 10 * exponent * Math.log10(d);
}

export function losQuality(distanceM: number, region: RadioRegion, video = false): number {
  const range = DJI_FPV_RANGE_M[region] * (video ? 0.92 : 1);
  const d = Number.isFinite(distanceM) ? Math.max(0, distanceM) : range + 1;
  if (d <= range) {
    const frac = d / range;
    // Clear LOS stays connected through the published range, with a gentle log fade.
    return clamp01(1 - 0.18 * Math.log10(1 + 9 * frac));
  }
  const extraDb = pathLossDb(d) - pathLossDb(range);
  return clamp01(0.2 - extraDb / POST_RANGE_FADE_DB);
}

export const RC_BAR_THRESHOLDS = [0.25, 0.5, 0.75, 1] as const;
export const VIDEO_BAR_THRESHOLDS = [0.2, 0.42, 0.66, 0.9] as const;

export function barsFromQuality(quality: number, previousBars = 4): number {
  const q = clamp01(quality);
  const rising = [0.1, 0.28, 0.48, 0.7];
  const falling = [0.06, 0.22, 0.42, 0.64];
  let bars = Math.min(4, previousBars);
  while (bars < 4 && q >= rising[bars]!) bars += 1;
  while (bars > 0 && q < falling[bars - 1]!) bars -= 1;
  return bars;
}

/** Remaining clear-LOS margin. 0 at the published range, negative beyond it. */
export function linkMargin(distanceM: number, region: RadioRegion, video = false): number {
  const range = DJI_FPV_RANGE_M[region] * (video ? 0.92 : 1);
  if (!Number.isFinite(distanceM)) return -1;
  return 1 - Math.max(0, distanceM) / range;
}

export function barsFromMargin(margin: number, video = false): number {
  const cuts = video ? VIDEO_BAR_THRESHOLDS : RC_BAR_THRESHOLDS;
  if (!(margin > 0)) return 0;
  const used = 1 - margin;
  if (used < cuts[0]) return 4;
  if (used < cuts[1]) return 3;
  if (used < cuts[2]) return 2;
  return 1;
}

export function barsFromDistance(distanceM: number, region: RadioRegion, video = false): number {
  return barsFromMargin(linkMargin(distanceM, region, video), video);
}

function barEdge(bars: number, video: boolean): number {
  const cuts = video ? VIDEO_BAR_THRESHOLDS : RC_BAR_THRESHOLDS;
  if (bars <= 1) return 0;
  if (bars === 2) return 1 - cuts[2];
  if (bars === 3) return 1 - cuts[1];
  return 1 - cuts[0];
}

const BAR_BAND = 0.25;
const BAR_HYSTERESIS = BAR_BAND * 0.05;
const BAR_DROP_DWELL_S = 1;
const BAR_RAISE_DWELL_S = 0.5;

export class BarHysteresis {
  bars = 4;
  private pending = 4;
  private pendingS = 0;

  reset(bars = 4): void {
    this.bars = bars;
    this.pending = bars;
    this.pendingS = 0;
  }

  step(margin: number, dt: number, video = false): number {
    const raw = barsFromMargin(margin, video);
    let desired = this.bars;
    if (raw < this.bars) {
      const edge = barEdge(this.bars, video);
      if (margin < edge - BAR_HYSTERESIS) desired = raw;
    } else if (raw > this.bars) {
      const edge = barEdge(this.bars + 1, video);
      if (margin > edge + BAR_HYSTERESIS) desired = raw;
    }
    if (desired === this.bars) {
      this.pending = this.bars;
      this.pendingS = 0;
      return this.bars;
    }
    if (desired !== this.pending) {
      this.pending = desired;
      this.pendingS = 0;
    }
    this.pendingS += Math.max(0, dt);
    const dwell = desired < this.bars ? BAR_DROP_DWELL_S : BAR_RAISE_DWELL_S;
    if (this.pendingS + 1e-9 >= dwell) {
      this.bars = desired > this.bars ? this.bars + 1 : this.bars - 1;
      this.pending = this.bars;
      this.pendingS = 0;
    }
    return this.bars;
  }
}

export function fresnelRadiusM(distanceM: number): number {
  const d = Math.max(1, distanceM);
  const lambda = C_MPS / CARRIER_HZ;
  // First Fresnel radius at mid-path, the usual LOS clearance check.
  return Math.sqrt((lambda * d) / 4);
}

export function countObstructions(
  world: CollisionWorld | null | undefined,
  antenna: Vec3,
  craft: Vec3,
): { hits: number; fresnelSoft: number } {
  if (!world) return { hits: 0, fresnelSoft: 0 };
  const delta = { x: craft.x - antenna.x, y: craft.y - antenna.y, z: craft.z - antenna.z };
  const distance = Math.hypot(delta.x, delta.y, delta.z);
  if (distance < 0.5) return { hits: 0, fresnelSoft: 0 };
  const dir = { x: delta.x / distance, y: delta.y / distance, z: delta.z / distance };
  let hits = 0;
  let travelled = 0.4;
  let origin = offset(antenna, dir, travelled);
  while (travelled < distance - 0.4 && hits < MAX_OBSTRUCTION_MARCH) {
    const remain = distance - travelled;
    const hit = world.queryCollision(origin, dir, remain);
    if (!hit) break;
    hits += 1;
    const step = Math.max(0.6, hit.distance + 0.45);
    travelled += step;
    origin = offset(antenna, dir, travelled);
  }

  let fresnelSoft = 0;
  if (hits === 0) {
    const radius = Math.min(8, Math.max(0.6, fresnelRadiusM(distance)));
    const offsets = fresnelOffsets(dir, radius * 0.6);
    let blocked = 0;
    for (const side of offsets) {
      const from = { x: antenna.x + side.x, y: antenna.y + side.y, z: antenna.z + side.z };
      const to = { x: craft.x + side.x, y: craft.y + side.y, z: craft.z + side.z };
      const sideDelta = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
      const sideDist = Math.hypot(sideDelta.x, sideDelta.y, sideDelta.z);
      if (sideDist < 0.5) continue;
      const sideDir = { x: sideDelta.x / sideDist, y: sideDelta.y / sideDist, z: sideDelta.z / sideDist };
      if (world.queryCollision(from, sideDir, sideDist)) blocked += 1;
    }
    fresnelSoft = blocked / offsets.length;
  }
  return { hits, fresnelSoft };
}

export function antennaAtHome(home: Vec3, world?: CollisionWorld | null): Vec3 {
  const ground = world ? groundDownAt(world, home.x, home.y) : null;
  const groundDown = ground ?? home.z;
  return { x: home.x, y: home.y, z: groundDown - PILOT_ANTENNA_AGL_M };
}

export class LinkQualityTracker {
  private filtered = 1;
  private bars = 4;
  private videoBars = 4;
  lastLosMs = 0;
  lastRaycasts = 0;
  private losAgeS = 1;
  private cachedHits = 0;
  private cachedSoft = 0;
  private cachedBlocker: string | null = null;
  private lost = false;
  private readonly rcBars = new BarHysteresis();
  private readonly videoBarState = new BarHysteresis();
  private lastValid: { craft: Vec3; home: Vec3; pilot: Vec3 } | null = null;
  private last: LinkQualitySample = {
    quality: 1,
    rawQuality: 1,
    bars: 4,
    videoBars: 4,
    videoQuality: 1,
    lost: false,
    weak: false,
    distanceM: 0,
    obstructions: 0,
    blocker: null,
    region: "CE",
  };

  reset(): void {
    this.filtered = 1;
    this.bars = 4;
    this.videoBars = 4;
    this.rcBars.reset(4);
    this.videoBarState.reset(4);
    this.lost = false;
    this.losAgeS = 1;
    this.lastValid = null;
    this.last = {
      quality: 1,
      rawQuality: 1,
      bars: 4,
      videoBars: 4,
      videoQuality: 1,
      lost: false,
      weak: false,
      distanceM: 0,
      obstructions: 0,
      blocker: null,
      region: "CE",
    };
  }

  snapshot(): LinkQualitySample {
    return { ...this.last };
  }

  step(input: LinkQualityInput): LinkQualitySample {
    const finite = (v: Vec3) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
    let craft = input.craft;
    let home = input.home;
    let pilot = input.pilot ?? antennaAtHome(home, input.world);
    if (!finite(craft) || !finite(home) || !finite(pilot)) {
      if (!this.lastValid) return this.snapshot();
      craft = this.lastValid.craft;
      home = this.lastValid.home;
      pilot = this.lastValid.pilot;
    } else {
      this.lastValid = { craft: { ...craft }, home: { ...home }, pilot: { ...pilot } };
    }
    const distanceM = Math.hypot(craft.x - pilot.x, craft.y - pilot.y, craft.z - pilot.z);
    let raw: number;
    let videoRaw: number;
    let obstructions = 0;
    if (input.forcedQuality !== undefined && input.forcedQuality !== null) {
      raw = clamp01(input.forcedQuality);
      videoRaw = input.forcedVideoQuality == null ? raw : clamp01(input.forcedVideoQuality);
    } else {
      raw = losQuality(distanceM, input.region, false);
      videoRaw = losQuality(distanceM, input.region, true);
      this.losAgeS += Math.max(0, input.dt);
      if (this.losAgeS >= 0.1) {
        const t0 = typeof performance !== "undefined" ? performance.now() : 0;
        const observed = countObstructions(input.world, pilot, craft);
        this.lastLosMs = typeof performance !== "undefined" ? performance.now() - t0 : 0;
        this.lastRaycasts = observed.hits + 1;
        this.cachedHits = observed.hits;
        this.cachedSoft = observed.fresnelSoft;
        this.cachedBlocker = observed.hits > 0 ? "obstruction" : null;
        this.losAgeS = 0;
      }
      obstructions = this.cachedHits;
      const penalty = this.cachedHits * OBSTRUCTION_LOSS + this.cachedSoft * FRESNEL_SOFT_LOSS;
      raw = clamp01(raw - penalty);
      videoRaw = clamp01(videoRaw - penalty * 1.15);
      const ground = input.world ? groundDownAt(input.world, craft.x, craft.y) : null;
      const agl = ground === null ? -craft.z : ground - craft.z;
      if (this.cachedHits > 0 && agl < 2.5) {
        raw = clamp01(raw - LOW_ALTITUDE_BLOCK_LOSS);
        videoRaw = clamp01(videoRaw - LOW_ALTITUDE_BLOCK_LOSS);
      }
      if (distanceM <= DJI_FPV_RANGE_M[input.region] && this.cachedHits === 0) {
        raw = Math.max(raw, 0.22);
      }
    }

    const dt = Math.max(0, input.dt);
    const forced = input.forcedQuality !== undefined && input.forcedQuality !== null;
    const alpha = forced || dt <= 0 ? 1 : 1 - Math.exp(-dt / LINK_FILTER_TAU_S);
    this.filtered = this.filtered + (raw - this.filtered) * alpha;
    const penalty = this.cachedHits * OBSTRUCTION_LOSS + this.cachedSoft * FRESNEL_SOFT_LOSS;
    const rcMargin = input.forcedQuality == null ? linkMargin(distanceM, input.region, false) - penalty : this.filtered - LINK_LOSS_QUALITY;
    const videoMargin = input.forcedQuality == null && input.forcedVideoQuality == null
      ? linkMargin(distanceM, input.region, true) - penalty * 1.15
      : videoRaw - LINK_LOSS_QUALITY;
    if (forced) {
      this.rcBars.reset(barsFromQuality(this.filtered, 4));
      this.videoBarState.reset(barsFromQuality(videoRaw, 4));
      this.bars = this.filtered < LINK_LOSS_QUALITY ? 0 : Math.max(1, this.rcBars.bars);
      this.videoBars = videoRaw < LINK_LOSS_QUALITY ? 0 : Math.max(1, this.videoBarState.bars);
      this.lost = this.filtered < LINK_LOSS_QUALITY;
    } else {
      this.bars = this.rcBars.step(rcMargin, dt, false);
      this.videoBars = this.videoBarState.step(videoMargin, dt, true);
      this.lost = this.bars === 0;
    }

    this.last = {
      quality: this.filtered,
      rawQuality: raw,
      bars: this.bars,
      videoBars: this.videoBars,
      videoQuality: videoRaw,
      lost: this.lost,
      weak: !this.lost && (this.bars <= 2 || this.filtered < LINK_WEAK_QUALITY),
      distanceM,
      obstructions,
      blocker: this.cachedBlocker,
      region: input.region,
    };
    return this.snapshot();
  }
}

function fresnelOffsets(dir: Vec3, radius: number): Vec3[] {
  const up = Math.abs(dir.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 };
  const sx = dir.y * up.z - dir.z * up.y;
  const sy = dir.z * up.x - dir.x * up.z;
  const sz = dir.x * up.y - dir.y * up.x;
  const sl = Math.hypot(sx, sy, sz) || 1;
  const side = { x: (sx / sl) * radius, y: (sy / sl) * radius, z: (sz / sl) * radius };
  const ux = dir.y * side.z - dir.z * side.y;
  const uy = dir.z * side.x - dir.x * side.z;
  const uz = dir.x * side.y - dir.y * side.x;
  const ul = Math.hypot(ux, uy, uz) || 1;
  const vert = { x: (ux / ul) * radius, y: (uy / ul) * radius, z: (uz / ul) * radius };
  return [side, { x: -side.x, y: -side.y, z: -side.z }, vert, { x: -vert.x, y: -vert.y, z: -vert.z }];
}

function offset(origin: Vec3, dir: Vec3, distance: number): Vec3 {
  return {
    x: origin.x + dir.x * distance,
    y: origin.y + dir.y * distance,
    z: origin.z + dir.z * distance,
  };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}
