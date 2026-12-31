import {
  CHUNK_SIZE_M, NED_FRAME, clamp,
  type BuildingProxy, type EnvironmentDataQuality, type EnvironmentLocation,
  type EnvironmentWorld, type HorizontalPoint, type ReadonlyVec3,
} from "./types";

/**
 * Provisional decoded format for one 512 m open-data chunk, served from the app origin.
 * Replace or adapt when FPV Developer's open-data world PR lands.
 */
export interface MapGrid<T extends Float32Array | Uint8Array> {
  /** size x size. index = northIndex * size + eastIndex; both indices increase with NED north and east. */
  readonly size: number;
  readonly values: T;
}

export const SNOW_CLASS = { ground: 0, roof: 1, water: 2, road: 3 } as const;

export interface MapBuilding {
  readonly sourceId: string;
  /** Outer footprint ring in local NED metres; first point need not be repeated. */
  readonly footprint: ReadonlyArray<readonly [north: number, east: number]>;
  readonly baseElevationM: number;
  readonly topElevationM: number;
  readonly roofType?: string | null;
}

export interface LandmarkChunkData {
  readonly id: string;
  /** Same collision mesh as MapManifest.landmarks[].collisionUrl. */
  readonly collisionUrl?: string;
  /** Oriented boxes baked offline from the landmark collision mesh. */
  readonly windProxies: readonly BuildingProxy[];
}

export interface EnvironmentChunk {
  readonly id: string;
  /** [min north, min east, max north, max east], as in MapManifest. */
  readonly boundsLocal: readonly [number, number, number, number];
  readonly dataQuality: EnvironmentDataQuality;
  /** Bare terrain, orthometric metres. Vertex samples include both chunk edges; NaN = missing. */
  readonly terrain?: MapGrid<Float32Array>;
  readonly buildings?: readonly MapBuilding[];
  readonly landmarks?: readonly LandmarkChunkData[];
  /** Cell-centred classes from SNOW_CLASS. */
  readonly snowMask?: MapGrid<Uint8Array>;
  readonly overheadShelter?: {
    /** Cell-centred upper elevation, orthometric metres; NaN = no shelter. Buildings, landmarks and OSM canopy. */
    readonly topElevationM: MapGrid<Float32Array>;
    /** Cell-centred lower elevation of the sheltering layer; allows tree canopy and roofs above open space. */
    readonly bottomElevationM?: MapGrid<Float32Array>;
    /** 0 = open, 255 = fully blocking; canopy may be partial. */
    readonly coverage: MapGrid<Uint8Array>;
  };
}

export interface WaterPolygon {
  readonly id: string;
  /** Orthometric water surface, metres MSL, per polygon. */
  readonly surfaceElevationM: number;
  readonly rings: ReadonlyArray<ReadonlyArray<readonly [north: number, east: number]>>;
}

/** Decode one Terrarium pixel: R * 256 + G + B / 256 - 32768. */
export function decodeTerrarium(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

export function chunkIndex(north: number, east: number): { chunkNorth: number; chunkEast: number } {
  return { chunkNorth: Math.floor(north / CHUNK_SIZE_M), chunkEast: Math.floor(east / CHUNK_SIZE_M) };
}

function key(i: number, j: number): number {
  return (i + 32768) * 65536 + (j + 32768);
}

/** Fit the minimum-area rectangle aligned with one of the footprint edges. */
export function fitBuilding(b: MapBuilding, id = b.sourceId): BuildingProxy | null {
  const pts: HorizontalPoint[] = b.footprint.map(([north, east]) => ({ north, east }));
  if (pts.length > 1) {
    const f = pts[0]!, l = pts[pts.length - 1]!;
    if (f.north === l.north && f.east === l.east) pts.pop();
  }
  if (pts.length < 3 || !(b.topElevationM > b.baseElevationM)) return null;
  let best: { area: number; angle: number; minA: number; maxA: number; minB: number; maxB: number } | null = null;
  const stride = Math.max(1, Math.ceil(pts.length / 64));
  for (let i = 0; i < pts.length; i += stride) {
    const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
    const dn = q.north - p.north, de = q.east - p.east;
    if (dn === 0 && de === 0) continue;
    const angle = Math.atan2(de, dn);
    const c = Math.cos(angle), s = Math.sin(angle);
    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    for (const v of pts) {
      const a = v.north * c + v.east * s;
      const d = -v.north * s + v.east * c;
      minA = Math.min(minA, a); maxA = Math.max(maxA, a);
      minB = Math.min(minB, d); maxB = Math.max(maxB, d);
    }
    const area = (maxA - minA) * (maxB - minB);
    if (!best || area < best.area - 1e-9) best = { area, angle, minA, maxA, minB, maxB };
  }
  if (!best || best.area <= 0) return null;
  const c = Math.cos(best.angle), s = Math.sin(best.angle);
  const a = (best.minA + best.maxA) / 2, d = (best.minB + best.maxB) / 2;
  const headingDeg = ((best.angle * 180 / Math.PI) % 360 + 360) % 360;
  return {
    id, sourceId: b.sourceId, source: "building",
    centerNorth: a * c - d * s,
    centerEast: a * s + d * c,
    baseElevationM: b.baseElevationM,
    topElevationM: b.topElevationM,
    halfLengthM: (best.maxA - best.minA) / 2,
    halfWidthM: (best.maxB - best.minB) / 2,
    headingDeg,
    axis: [Math.cos(headingDeg * Math.PI / 180), Math.sin(headingDeg * Math.PI / 180), headingDeg],
    roofType: b.roofType ?? "unknown",
  };
}

const CELL_M = 128;
export const MAX_BUILDING_CANDIDATES = 16;
const EMPTY: readonly BuildingProxy[] = Object.freeze([]);

interface IndexedBuilding {
  proxy: BuildingProxy;
  owners: Set<string>;
  cells: number[];
}

export class ChunkedEnvironmentWorld implements EnvironmentWorld {
  readonly frame = NED_FRAME;
  readonly origin: EnvironmentLocation["origin"];
  readonly locationId: string;
  /** Incremented on every chunk addition or removal. */
  revision = 0;
  private readonly chunks = new Map<number, EnvironmentChunk>();
  private lastChunkKey = -1;
  private lastChunk: EnvironmentChunk | null = null;
  private secondChunkKey = -1;
  private secondChunk: EnvironmentChunk | null = null;
  private lastCellKey = -1;
  private lastCandidates: readonly BuildingProxy[] = EMPTY;
  private readonly waterBounds: ReadonlyArray<readonly [number, number, number, number]>;
  private readonly buildings = new Map<string, IndexedBuilding>();
  private readonly cells = new Map<number, IndexedBuilding[]>();
  private readonly candidates = new Map<number, readonly BuildingProxy[]>();
  private readonly collision: ((north: number, east: number) => number | null) | undefined;

  constructor(
    location: EnvironmentLocation,
    readonly waterPolygons: readonly WaterPolygon[] = [],
    collision?: (north: number, east: number) => number | null,
  ) {
    const f = location.frame;
    if (f && (f.world !== "NED" || f.body !== "FRD" || f.anchor !== "origin"))
      throw new RangeError("Location frame must be local NED/FRD anchored at origin.");
    this.origin = { ...location.origin };
    this.locationId = location.id;
    this.collision = collision;
    this.waterBounds = waterPolygons.map(w => {
      let minN = Infinity, minE = Infinity, maxN = -Infinity, maxE = -Infinity;
      for (const ring of w.rings) for (const [n, e] of ring) {
        minN = Math.min(minN, n); maxN = Math.max(maxN, n);
        minE = Math.min(minE, e); maxE = Math.max(maxE, e);
      }
      return [minN, minE, maxN, maxE] as const;
    });
  }

  /** Add or replace a decoded chunk between physics steps. */
  addChunk(chunk: EnvironmentChunk): void {
    const [n0, e0, n1, e1] = chunk.boundsLocal;
    const i = n0 / CHUNK_SIZE_M, j = e0 / CHUNK_SIZE_M;
    if (!Number.isInteger(i) || !Number.isInteger(j) || n1 - n0 !== CHUNK_SIZE_M || e1 - e0 !== CHUNK_SIZE_M)
      throw new RangeError("Chunk bounds must be aligned 512 m NED squares.");
    this.removeChunk(i, j);
    this.clearLookupCache();
    this.chunks.set(key(i, j), chunk);
    const changed = new Set<number>();
    const list: BuildingProxy[] = [];
    for (const b of chunk.buildings ?? []) {
      const p = fitBuilding(b);
      if (p) list.push(p);
    }
    for (const l of chunk.landmarks ?? []) {
      for (const p of l.windProxies) list.push({ ...p, source: "landmark" });
    }
    for (const p of list) {
      const h = p.topElevationM - p.baseElevationM;
      if (h < 2) continue;
      const id = p.source === "landmark" ? "landmark:" + p.id : "building:" + p.id;
      const existing = this.buildings.get(id);
      if (existing) { existing.owners.add(chunk.id); continue; }
      const reach = Math.hypot(p.halfLengthM, p.halfWidthM) + Math.min(6 * h, 300);
      const cells: number[] = [];
      const entry: IndexedBuilding = { proxy: p, owners: new Set([chunk.id]), cells };
      for (let a = Math.floor((p.centerNorth - reach) / CELL_M); a <= Math.floor((p.centerNorth + reach) / CELL_M); a++) {
        for (let b = Math.floor((p.centerEast - reach) / CELL_M); b <= Math.floor((p.centerEast + reach) / CELL_M); b++) {
          const k = key(a, b);
          let arr = this.cells.get(k);
          if (!arr) { arr = []; this.cells.set(k, arr); }
          arr.push(entry);
          cells.push(k);
          changed.add(k);
        }
      }
      this.buildings.set(id, entry);
    }
    this.rebuild(changed);
  }

  /** Load several chunks and rebuild each affected spatial cell only once. */
  addChunks(chunks: Iterable<EnvironmentChunk>): void {
    if (this.deferred !== null) throw new Error("Chunk loading is already in progress.");
    const deferred = new Set<number>();
    this.deferred = deferred;
    try {
      for (const chunk of chunks) this.addChunk(chunk);
    } finally {
      this.deferred = null;
      this.rebuild(deferred);
    }
  }

  removeChunk(chunkNorth: number, chunkEast: number): void {
    const k = key(chunkNorth, chunkEast);
    const old = this.chunks.get(k);
    if (!old) return;
    this.clearLookupCache();
    this.chunks.delete(k);
    const changed = new Set<number>();
    for (const [id, entry] of this.buildings) {
      if (!entry.owners.delete(old.id) || entry.owners.size > 0) continue;
      this.buildings.delete(id);
      for (const c of entry.cells) {
        const arr = this.cells.get(c)?.filter(e => e !== entry) ?? [];
        if (arr.length) this.cells.set(c, arr); else this.cells.delete(c);
        changed.add(c);
      }
    }
    this.rebuild(changed);
  }

  private deferred: Set<number> | null = null;
  private rebuild(changed: Set<number>): void {
    if (this.deferred !== null) {
      for (const k of changed) this.deferred.add(k);
      return;
    }
    this.clearLookupCache();
    for (const k of changed) {
      const list = this.cells.get(k);
      if (!list) { this.candidates.delete(k); continue; }
      const i = Math.floor(k / 65536) - 32768;
      const j = k % 65536 - 32768;
      const cn = (i + 0.5) * CELL_M, ce = (j + 0.5) * CELL_M;
      const score = (b: BuildingProxy): number =>
        (b.topElevationM - b.baseElevationM) /
        (1 + Math.hypot(b.centerNorth - cn, b.centerEast - ce) / 50);
      const sorted = list.map(e => ({ p: e.proxy, score: score(e.proxy) }));
      sorted.sort((a, b) => b.score - a.score || (a.p.id < b.p.id ? -1 : a.p.id > b.p.id ? 1 : 0));
      this.candidates.set(k, sorted.slice(0, MAX_BUILDING_CANDIDATES).map(e => e.p));
    }
  }

  private clearLookupCache(): void {
    this.revision++;
    this.lastChunkKey = -1;
    this.lastChunk = null;
    this.secondChunkKey = -1;
    this.secondChunk = null;
    this.lastCellKey = -1;
    this.lastCandidates = EMPTY;
  }

  getChunk(north: number, east: number): EnvironmentChunk | null {
    // Avoid map lookups for repeated queries in the same chunk.
    const last = this.lastChunk;
    if (last !== null) {
      const b = last.boundsLocal;
      if (north >= b[0] && north < b[2] && east >= b[1] && east < b[3]) return last;
    }
    const k = key(Math.floor(north / CHUNK_SIZE_M), Math.floor(east / CHUNK_SIZE_M));
    if (k === this.lastChunkKey) return this.lastChunk;
    if (k === this.secondChunkKey) {
      const c = this.secondChunk;
      this.secondChunkKey = this.lastChunkKey; this.secondChunk = this.lastChunk;
      this.lastChunkKey = k; this.lastChunk = c;
      return c;
    }
    const c = this.chunks.get(k) ?? null;
    this.secondChunkKey = this.lastChunkKey; this.secondChunk = this.lastChunk;
    this.lastChunkKey = k;
    this.lastChunk = c;
    return c;
  }

  getDataQuality(north: number, east: number): EnvironmentDataQuality {
    const q = this.getChunk(north, east)?.dataQuality;
    return q === "open" ? "open" : "unknown";
  }

  getTerrainElevationM(north: number, east: number): number {
    const c = this.getChunk(north, east);
    const g = c?.terrain;
    if (!c || !g || g.size < 1) return NaN;
    const n = g.size;
    if (n === 1) return g.values[0] ?? NaN;
    const a = clamp((north - c.boundsLocal[0]) / CHUNK_SIZE_M, 0, 1) * (n - 1);
    const b = clamp((east - c.boundsLocal[1]) / CHUNK_SIZE_M, 0, 1) * (n - 1);
    const i = Math.min(n - 2, Math.floor(a)), j = Math.min(n - 2, Math.floor(b));
    const fa = a - i, fb = b - j;
    const v = g.values;
    const k = i * n + j;
    const h00 = v[k]!, h01 = v[k + 1]!, h10 = v[k + n]!, h11 = v[k + n + 1]!;
    return (h00 * (1 - fb) + h01 * fb) * (1 - fa) + (h10 * (1 - fb) + h11 * fb) * fa;
  }

  getWaterSurfaceElevationM(north: number, east: number): number | null {
    for (let i = 0; i < this.waterPolygons.length; i++) {
      const w = this.waterPolygons[i]!;
      const bounds = this.waterBounds[i]!;
      if (north < bounds[0] || east < bounds[1] || north > bounds[2] || east > bounds[3]) continue;
      let inside = false;
      // Even-odd rule across outer and inner rings.
      for (let r = 0; r < w.rings.length; r++) {
        const ring = w.rings[r]!;
        for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
          const p = ring[a]!, q = ring[b]!;
          if ((p[1] > east) !== (q[1] > east) &&
              north < (q[0] - p[0]) * (east - p[1]) / (q[1] - p[1]) + p[0]) inside = !inside;
        }
      }
      if (inside) return w.surfaceElevationM;
    }
    return null;
  }

  getGroundDown(north: number, east: number): number | null {
    if (this.collision) return this.collision(north, east);
    const c = this.getChunk(north, east);
    if (!c) return null;
    let h = this.getTerrainElevationM(north, east);
    const water = this.getWaterSurfaceElevationM(north, east);
    if (water !== null) h = Number.isFinite(h) ? Math.max(h, water) : water;
    if (!Number.isFinite(h)) return null;
    const sh = c.overheadShelter;
    const k = sh ? cellIndex(c, sh.topElevationM.size, north, east) : -1;
    if (sh && k >= 0) {
      // Trees do not become landing ground; only use the mask where the snow class is a roof.
      const snow = this.getSnowClass(north, east);
      const top = sh.topElevationM.values[k]!;
      if (snow === SNOW_CLASS.roof && Number.isFinite(top)) h = Math.max(h, top);
    }
    return 0 - (h - this.origin.elevationM);
  }

  readonly getNearbyBuildings = (north: number, east: number): readonly BuildingProxy[] => {
    const k = key(Math.floor(north / CELL_M), Math.floor(east / CELL_M));
    if (k === this.lastCellKey) return this.lastCandidates;
    const list = this.candidates.get(k) ?? EMPTY;
    this.lastCellKey = k;
    this.lastCandidates = list;
    return list;
  };

  readonly forEachNearbyBuilding = (north: number, east: number, visitor: (b: BuildingProxy) => void): void => {
    const list = this.getNearbyBuildings(north, east);
    for (let i = 0; i < list.length; i++) visitor(list[i]!);
  };

  /** Roof/ground/water/road class, or null when the mask is absent. */
  getSnowClass(north: number, east: number): number | null {
    const c = this.getChunk(north, east);
    const m = c?.snowMask;
    if (!c || !m || m.size < 1) return null;
    const v = m.values[cellIndex(c, m.size, north, east)];
    return v === undefined ? null : v;
  }

  /** Fraction of vertical precipitation blocked overhead, 0..1. Missing data returns 0. */
  overheadShelter(p: ReadonlyVec3): number {
    const c = this.getChunk(p.x, p.y);
    const sh = c?.overheadShelter;
    if (!c || !sh) return 0;
    const k = cellIndex(c, sh.coverage.size, p.x, p.y);
    if (k < 0) return 0;
    const top = sh.topElevationM.values[k]!;
    if (!Number.isFinite(top)) return 0;
    const alt = this.origin.elevationM - p.z;
    if (alt >= top - 0.2) return 0;
    return (sh.coverage.values[k] ?? 0) / 255;
  }
}

/** Snow receptivity for a mask class. Montréal roads are partially cleared. */
export function snowReceptivity(snowClass: number | null): number {
  switch (snowClass) {
    case SNOW_CLASS.ground: return 1;
    case SNOW_CLASS.roof: return 0.9;
    case SNOW_CLASS.water: return 0;
    case SNOW_CLASS.road: return 0.15;
    default: return 1;
  }
}

function cellIndex(c: EnvironmentChunk, size: number, north: number, east: number): number {
  if (size < 1) return -1;
  const i = clamp(Math.floor((north - c.boundsLocal[0]) / CHUNK_SIZE_M * size), 0, size - 1);
  const j = clamp(Math.floor((east - c.boundsLocal[1]) / CHUNK_SIZE_M * size), 0, size - 1);
  return i * size + j;
}

export const ENVIRONMENT_LOCATIONS = {
  "test-field": { id: "test-field", frame: NED_FRAME, origin: { lat: null, lon: null, elevationM: 0 }, timeZone: "America/Toronto" },
  "puerto-plata": { id: "puerto-plata", frame: NED_FRAME, origin: { lat: 19.804147, lon: -70.695883, elevationM: 9.5 }, timeZone: "America/Santo_Domingo" },
  "cabarete": { id: "cabarete", frame: NED_FRAME, origin: { lat: 19.750546, lon: -70.407649, elevationM: 6.2 }, timeZone: "America/Santo_Domingo" },
  "montreal": { id: "montreal", frame: NED_FRAME, origin: { lat: 45.504234, lon: -73.552987, elevationM: 13.3 }, timeZone: "America/Toronto" },
  "mtl-olympic-stadium": { id: "mtl-olympic-stadium", frame: NED_FRAME, origin: { lat: 45.557798, lon: -73.551646, elevationM: 29.6 }, timeZone: "America/Toronto" },
} as const;

/** Sea surface at Puerto Plata and Cabarete. St. Lawrence must be supplied as water polygons by Maps. */
export const PUERTO_PLATA_CABARETE_SEA_ELEVATION_M = 0;
