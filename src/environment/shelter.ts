import { clamp, type BuildingProxy, type EnvironmentWorld, type ShelterSample } from "./types";

const DEG = Math.PI / 180;
const GRID_H = 2;
const GRID_V = 2;
const GRID_MASK = 511;

function smooth(lo: number, hi: number, x: number): number {
  let t = (x - lo) / (hi - lo);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

/** Allocation-free analytic shelter approximation in local NED horizontal coordinates (north, east). */
export class ShelterModel {
  readonly result: ShelterSample = { horizontalFactor: 1, upwardMps: 0, turbulenceMultiplier: 1 };
  private north = 0;
  private east = 0;
  private alt = 0;
  private dn = 0;
  private de = 0;
  private speed = 0;
  private deficit = 0;
  private speedup = 0;
  private wake = 0;
  private vertical = 0;
  private cacheNorth = Number.NaN;
  private cacheEast = Number.NaN;
  private cacheAlt = Number.NaN;
  private cacheDn = Number.NaN;
  private cacheDe = Number.NaN;
  private cacheSpeed = Number.NaN;
  private cacheEnabled = false;
  private count = 0;
  private readonly index = new Map<string, number>();
  private identity = new WeakMap<BuildingProxy, number>();
  private norths = new Float64Array(32);
  private easts = new Float64Array(32);
  private bases = new Float64Array(32);
  private halfL = new Float64Array(32);
  private halfW = new Float64Array(32);
  private cbs = new Float64Array(32);
  private sbs = new Float64Array(32);
  private heights = new Float64Array(32);
  private wakes = new Float64Array(32);
  private reach2 = new Float64Array(32);
  private expScale = new Float64Array(32);
  private depths = new Float64Array(32);
  private widths = new Float64Array(32);
  private wakeCross = new Float64Array(32);
  private sideCross = new Float64Array(32);
  private roofCross = new Float64Array(32);
  private h08 = new Float64Array(32);
  private h13 = new Float64Array(32);
  private h15 = new Float64Array(32);
  private h16 = new Float64Array(32);
  private wakeVert = new Float64Array(32);
  private frontVert = new Float64Array(32);
  private shapeSeen = new Int32Array(32);
  private shapeGeneration = 1;
  private shapeDn = Number.NaN;
  private shapeDe = Number.NaN;
  private seen = new Int32Array(32);
  private seenCount = 0;
  private readonly collect = (building: BuildingProxy): void => {
    let index = this.identity.get(building);
    if (index === undefined) {
      index = this.slot(building);
      this.identity.set(building, index);
    }
    this.seen[this.seenCount++] = index;
    if (this.seenCount === this.seen.length) this.growSeen();
  };


  // Bounded, reusable grid of shelter coefficients for chunked worlds (2 m in N, E and altitude).
  private readonly vertexCoords = new Float64Array(512 * 3);
  private readonly vertexValues = new Float64Array(512 * 3);
  private readonly vertexValid = new Uint8Array(512);
  private readonly cellValues = new Float64Array(24);
  private gridWorld: EnvironmentWorld | null = null;
  private gridRevision = -1;
  private gridDn = NaN;
  private gridDe = NaN;
  private gridValid = false;
  private gi = 0; private gj = 0; private gk = 0;
  private terrainN0 = Number.NaN;
  private terrainE0 = Number.NaN;
  private terrainH0 = Number.NaN;
  private terrainN1 = Number.NaN;
  private terrainE1 = Number.NaN;
  private terrainH1 = Number.NaN;
  private terrainN2 = Number.NaN;
  private terrainE2 = Number.NaN;
  private terrainH2 = Number.NaN;
  private terrainN3 = Number.NaN;
  private terrainE3 = Number.NaN;
  private terrainH3 = Number.NaN;

  constructor(public world: EnvironmentWorld) {}

  setWorld(world: EnvironmentWorld): void {
    this.world = world;
    this.index.clear();
    this.count = 0;
    this.identity = new WeakMap();
    this.cacheNorth = Number.NaN;
    this.gridValid = false;
    this.gridWorld = null;
    this.vertexValid.fill(0);
    this.terrainN0 = Number.NaN;
  }

  private grow(): void {
    const n = this.norths.length * 2;
    const copy = (src: Float64Array) => {
      const next = new Float64Array(n);
      next.set(src);
      return next;
    };
    this.norths = copy(this.norths);
    this.easts = copy(this.easts);
    this.bases = copy(this.bases);
    this.halfL = copy(this.halfL);
    this.halfW = copy(this.halfW);
    this.cbs = copy(this.cbs);
    this.sbs = copy(this.sbs);
    this.heights = copy(this.heights);
    this.wakes = copy(this.wakes);
    this.reach2 = copy(this.reach2);
    this.expScale = copy(this.expScale);
    this.depths = copy(this.depths);
    this.widths = copy(this.widths);
    this.wakeCross = copy(this.wakeCross);
    this.sideCross = copy(this.sideCross);
    this.roofCross = copy(this.roofCross);
    this.h08 = copy(this.h08);
    this.h13 = copy(this.h13);
    this.h15 = copy(this.h15);
    this.h16 = copy(this.h16);
    this.wakeVert = copy(this.wakeVert);
    this.frontVert = copy(this.frontVert);
    const nextShapes = new Int32Array(n);
    nextShapes.set(this.shapeSeen);
    this.shapeSeen = nextShapes;
  }

  private growSeen(): void {
    const next = new Int32Array(this.seen.length * 2);
    next.set(this.seen);
    this.seen = next;
  }

  private slot(b: BuildingProxy): number {
    const existing = this.index.get(b.id);
    const heightM = b.topElevationM - b.baseElevationM;
    if (existing !== undefined && this.heights[existing] === heightM && this.norths[existing] === b.centerNorth) {
      if (this.world.revision !== undefined) this.identity.set(b, existing);
      return existing;
    }
    const i = existing ?? this.count++;
    if (i >= this.norths.length) this.grow();
    const wakeLength = Math.min(6 * heightM, 300);
    const half = Math.hypot(b.halfLengthM, b.halfWidthM);
    const reach = half + wakeLength + 1.15 * (half + 0.15 * wakeLength) + 2;
    this.index.set(b.id, i);
    this.norths[i] = b.centerNorth;
    this.easts[i] = b.centerEast;
    this.bases[i] = b.baseElevationM;
    this.halfL[i] = b.halfLengthM;
    this.halfW[i] = b.halfWidthM;
    this.cbs[i] = Math.cos(b.headingDeg * DEG);
    this.sbs[i] = Math.sin(b.headingDeg * DEG);
    this.heights[i] = heightM;
    this.wakes[i] = wakeLength;
    this.reach2[i] = reach * reach;
    this.expScale[i] = Math.min(2.5 * heightM, 125);
    this.shapeSeen[i] = 0;
    if (this.world.revision !== undefined) this.identity.set(b, i);
    return i;
  }

  private refreshShapes(): void {
    if (this.shapeDn === this.dn && this.shapeDe === this.de) return;
    this.shapeGeneration++;
    this.shapeDn = this.dn; this.shapeDe = this.de;
  }

  private refreshShape(i: number): void {
    if (this.shapeSeen[i] === this.shapeGeneration) return;
    this.shapeSeen[i] = this.shapeGeneration;
    const dn = this.dn, de = this.de;
    const rn = -de, re = dn;
    const cb = this.cbs[i]!, sb = this.sbs[i]!;
    const halfL = this.halfL[i]!, halfW = this.halfW[i]!;
    this.depths[i] = Math.abs(cb * dn + sb * de) * halfL + Math.abs(-sb * dn + cb * de) * halfW;
    const width = Math.abs(cb * rn + sb * re) * halfL + Math.abs(-sb * rn + cb * re) * halfW;
    const height = this.heights[i]!;
    this.widths[i] = width;
    this.wakeCross[i] = 1.15 * (width + 0.15 * this.wakes[i]!) + 0.5;
    this.sideCross[i] = width + 0.6 * height + 0.5;
    this.roofCross[i] = 1.2 * width + 0.5;
    this.h08[i] = 0.8 * height;
    this.h13[i] = 1.3 * height;
    this.h15[i] = 1.5 * height;
    this.h16[i] = 1.6 * height;
    this.wakeVert[i] = Math.max(1, 0.3 * height);
    this.frontVert[i] = Math.max(1, 0.5 * height);
  }

  private apply(i: number): void {
    const H = this.heights[i]!;
    if (!(H > 0)) return;
    const n = this.north - this.norths[i]!;
    const e = this.east - this.easts[i]!;
    if (n * n + e * e > this.reach2[i]!) return;
    const z = this.alt - this.bases[i]!;
    const h16 = this.h16[i]!;
    if (z < -2 || z > h16) return;
    const dn = this.dn, de = this.de;
    const depth = this.depths[i]!;
    const width = this.widths[i]!;
    const along = n * dn + e * de;
    const wakeLength = this.wakes[i]!;
    const h15 = this.h15[i]!;
    if (along >= depth + wakeLength || along <= -depth - h15) return;
    const cross = Math.abs(n * -de + e * dn);
    const wakeCross = this.wakeCross[i]!;
    const sideCross = this.sideCross[i]!;
    const roofCross = this.roofCross[i]!;
    if (cross > wakeCross && cross > sideCross && (z < H || cross > roofCross)) return;
    const h08 = this.h08[i]!;
    const h13 = this.h13[i]!;
    const verticalMask = z >= h13 ? 0 : z <= h08 ? 1 : 1 - smooth(h08, h13, z);
    const x = along - depth;

    if (x >= 0 && x < wakeLength) {
      const spread = width + 0.15 * x;
      const lateral = cross >= 1.15 * spread + 0.5 ? 0 : cross <= 0.75 * spread ? 1 : 1 - smooth(0.75 * spread, 1.15 * spread + 0.5, cross);
      if (lateral > 0) {
        const end = x <= 0.6 * wakeLength ? 1 : 1 - smooth(0.6 * wakeLength, wakeLength, x);
        const influence = Math.exp(-x / this.expScale[i]!) * lateral * end * verticalMask;
        this.deficit = 1 - (1 - this.deficit) * (1 - 0.7 * influence);
        this.wake = Math.max(this.wake, influence);
        this.vertical -= this.speed * 0.12 * influence * smooth(0, this.wakeVert[i]!, z);
      }
    } else if (along <= -depth) {
      const front = -depth - along;
      if (front < h15) {
        const lateral = cross >= 1.2 * width + 0.5 ? 0 : cross <= 0.8 * width ? 1 : 1 - smooth(0.8 * width, 1.2 * width + 0.5, cross);
        if (lateral > 0) {
          const influence = (1 - smooth(0, h15, front)) * lateral;
          this.deficit = 1 - (1 - this.deficit) * (1 - 0.35 * influence * verticalMask);
          this.vertical += this.speed * 0.20 * influence * smooth(0, this.frontVert[i]!, z) * (1 - smooth(H, h15, z));
        }
      }
    }

    const axialAbs = Math.abs(along);
    const axial = axialAbs <= depth ? 1 : axialAbs >= depth + 0.5 * H ? 0 : 1 - smooth(depth, depth + 0.5 * H, axialAbs);
    if (axial <= 0) return;
    const side = cross <= 0.8 * width || cross >= sideCross ? 0
      : smooth(0.8 * width, width + 0.1 * H, cross) * (1 - smooth(width + 0.1 * H, sideCross, cross));
    const roof = z <= H || z >= h16 || cross >= roofCross ? 0
      : smooth(H, 1.15 * H, z) * (1 - smooth(1.15 * H, h16, z)) * (1 - smooth(0.8 * width, roofCross, cross));
    if (side <= 0 && roof <= 0) return;
    this.speedup = Math.max(this.speedup, 0.15 * axial * Math.max(side * verticalMask, roof));
    this.wake = Math.max(this.wake, 0.5 * axial * Math.max(side * verticalMask, roof));
  }

  /** Chunked worlds use trilinear interpolation of lazily computed, deterministic shelter coefficients. */
  sample(north: number, east: number, altitudeMsl: number, dirNorth: number, dirEast: number, speedMps: number, enabled = true, interpolateGrid = true): ShelterSample {
    const w = this.world;
    if (!interpolateGrid || !enabled || speedMps <= 0 || w.revision === undefined || w.getNearbyBuildings === undefined ||
        !Number.isFinite(north) || !Number.isFinite(east) || !Number.isFinite(altitudeMsl))
      return this.analyticSample(north, east, altitudeMsl, dirNorth, dirEast, speedMps, enabled);

    if (this.gridWorld !== w || this.gridRevision !== w.revision ||
        this.gridDn !== dirNorth || this.gridDe !== dirEast) {
      this.vertexValid.fill(0);
      this.gridValid = false;
      this.gridWorld = w; this.gridRevision = w.revision;
      this.gridDn = dirNorth; this.gridDe = dirEast;
    }
    const fn = north / GRID_H, fe = east / GRID_H, fv = altitudeMsl / GRID_V;
    const i = Math.floor(fn), j = Math.floor(fe), k = Math.floor(fv);
    const g = this.cellValues;
    if (!this.gridValid || i !== this.gi || j !== this.gj || k !== this.gk) {
      for (let c = 0; c < 8; c++) {
        const a = i + (c & 1), b = j + ((c >> 1) & 1), d = k + ((c >> 2) & 1);
        const slot = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(d, 83492791)) & GRID_MASK;
        const q = slot * 3;
        if (this.vertexValid[slot] !== 1 || this.vertexCoords[q] !== a ||
            this.vertexCoords[q + 1] !== b || this.vertexCoords[q + 2] !== d) {
          const v = this.analyticSample(a * GRID_H, b * GRID_H, d * GRID_V, dirNorth, dirEast, 1, true);
          this.vertexCoords[q] = a; this.vertexCoords[q + 1] = b; this.vertexCoords[q + 2] = d;
          this.vertexValues[q] = v.horizontalFactor;
          this.vertexValues[q + 1] = v.upwardMps;
          this.vertexValues[q + 2] = v.turbulenceMultiplier;
          this.vertexValid[slot] = 1;
        }
        g[c * 3] = this.vertexValues[q]!;
        g[c * 3 + 1] = this.vertexValues[q + 1]!;
        g[c * 3 + 2] = this.vertexValues[q + 2]!;
      }
      this.gridValid = true;
      this.gi = i; this.gj = j; this.gk = k;
    }
    const x = fn - i, y = fe - j, z = fv - k;
    const r = this.result;
    r.horizontalFactor = interpolate(g, 0, x, y, z);
    r.upwardMps = speedMps * interpolate(g, 1, x, y, z);
    r.turbulenceMultiplier = interpolate(g, 2, x, y, z);
    // The shared result no longer holds the last analytic value.
    this.cacheNorth = Number.NaN;
    return r;
  }

  private analyticSample(north: number, east: number, altitudeMsl: number, dirNorth: number, dirEast: number, speedMps: number, enabled = true): ShelterSample {
    const r = this.result;
    if (
      enabled && speedMps > 0 &&
      north === this.cacheNorth && east === this.cacheEast && altitudeMsl === this.cacheAlt &&
      dirNorth === this.cacheDn && dirEast === this.cacheDe && speedMps === this.cacheSpeed && enabled === this.cacheEnabled
    ) return r;
    r.horizontalFactor = 1;
    r.upwardMps = 0;
    r.turbulenceMultiplier = 1;
    if (!enabled || speedMps <= 0) {
      this.cacheNorth = Number.NaN;
      return r;
    }

    const w = this.world;
    this.north = north; this.east = east; this.alt = altitudeMsl;
    this.dn = dirNorth; this.de = dirEast; this.speed = speedMps;
    this.deficit = 0; this.speedup = 0; this.wake = 0; this.vertical = 0;
    this.seenCount = 0;
    if (w.getNearbyBuildings !== undefined) {
      const list = w.getNearbyBuildings(north, east);
      for (let i = 0; i < list.length; i++) {
        const building = list[i]!;
        let index = this.identity.get(building);
        if (index === undefined) {
          index = this.slot(building);
          this.identity.set(building, index);
        }
        this.seen[this.seenCount++] = index;
        if (this.seenCount === this.seen.length) this.growSeen();
      }
    } else {
      w.forEachNearbyBuilding?.(north, east, this.collect);
    }
    this.refreshShapes();
    const shapeSeen = this.shapeSeen;
    const generation = this.shapeGeneration;
    for (let k = 0; k < this.seenCount; k++) {
      const i = this.seen[k]!;
      if (shapeSeen[i] !== generation) this.refreshShape(i);
      this.apply(i);
    }

    let slope = 0;
    let lee = 0;
    if (w.getTerrainElevationM) {
      const terrain = this.terrainAt(w, north, east, 0);
      if (Number.isFinite(terrain)) {
        const h = Math.max(0, altitudeMsl - terrain);
        const ahead = this.terrainAt(w, north + 10 * dirNorth, east + 10 * dirEast, 1);
        const behind = this.terrainAt(w, north - 10 * dirNorth, east - 10 * dirEast, 2);
        const upwind = this.terrainAt(w, north - 40 * dirNorth, east - 40 * dirEast, 3);
        if (Number.isFinite(ahead) && Number.isFinite(behind) && Number.isFinite(upwind)) {
          if (ahead !== terrain || behind !== terrain || upwind !== terrain) {
            slope = clamp((ahead - behind) / 20, -1, 1);
            const leeDrop = Math.max(0, upwind - terrain);
            lee = smooth(2, 20, leeDrop) * clamp(-slope / 0.2, 0, 1) * Math.exp(-h / Math.max(10, leeDrop));
            r.upwardMps = slope * Math.exp(-h / 80);
          }
        }
      }
    }

    const horizontal = clamp(1 - this.deficit + this.speedup * (1 - this.deficit), 0.2, 1.15) * (1 - 0.4 * lee);
    r.horizontalFactor = horizontal;
    r.upwardMps = clamp(this.vertical + speedMps * horizontal * r.upwardMps, -0.5 * speedMps, 0.5 * speedMps);
    r.turbulenceMultiplier = 1 + 0.8 * Math.max(this.wake, lee);
    this.cacheNorth = north;
    this.cacheEast = east;
    this.cacheAlt = altitudeMsl;
    this.cacheDn = dirNorth;
    this.cacheDe = dirEast;
    this.cacheSpeed = speedMps;
    this.cacheEnabled = enabled;
    return r;
  }

  private terrainAt(world: EnvironmentWorld, north: number, east: number, slot: 0 | 1 | 2 | 3): number {
    if (slot === 0 && north === this.terrainN0 && east === this.terrainE0) return this.terrainH0;
    if (slot === 1 && north === this.terrainN1 && east === this.terrainE1) return this.terrainH1;
    if (slot === 2 && north === this.terrainN2 && east === this.terrainE2) return this.terrainH2;
    if (slot === 3 && north === this.terrainN3 && east === this.terrainE3) return this.terrainH3;
    const height = world.getTerrainElevationM!(north, east);
    if (slot === 0) { this.terrainN0 = north; this.terrainE0 = east; this.terrainH0 = height; }
    else if (slot === 1) { this.terrainN1 = north; this.terrainE1 = east; this.terrainH1 = height; }
    else if (slot === 2) { this.terrainN2 = north; this.terrainE2 = east; this.terrainH2 = height; }
    else { this.terrainN3 = north; this.terrainE3 = east; this.terrainH3 = height; }
    return height;
  }
}

function interpolate(g: Float64Array, o: number, x: number, y: number, z: number): number {
  const a = g[o]! + (g[o + 3]! - g[o]!) * x;
  const b = g[o + 6]! + (g[o + 9]! - g[o + 6]!) * x;
  const c = g[o + 12]! + (g[o + 15]! - g[o + 12]!) * x;
  const d = g[o + 18]! + (g[o + 21]! - g[o + 18]!) * x;
  const lo = a + (b - a) * y;
  const hi = c + (d - c) * y;
  return lo + (hi - lo) * z;
}
