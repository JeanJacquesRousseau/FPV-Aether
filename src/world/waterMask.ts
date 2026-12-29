export interface WaterPolygon {
  /** Legacy outer ring. Prefer `outer` when present. */
  ring?: Array<[number, number]>;
  outer?: Array<[number, number]>;
  inners?: Array<Array<[number, number]>>;
}

interface PolygonBounds {
  minNorth: number;
  maxNorth: number;
  minEast: number;
  maxEast: number;
}

export function waterOuterRing(poly: WaterPolygon): Array<[number, number]> {
  const ring = poly.outer ?? poly.ring;
  if (!ring || ring.length < 3) return [];
  return ring;
}

export function pointInRing(north: number, east: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ni, ei] = ring[i]!;
    const [nj, ej] = ring[j]!;
    const intersects = ei > east !== ej > east && north < ((nj - ni) * (east - ei)) / (ej - ei + 0.0) + ni;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function polygonContainsPoint(poly: WaterPolygon, north: number, east: number): boolean {
  const outer = waterOuterRing(poly);
  if (outer.length < 3 || !pointInRing(north, east, outer)) return false;
  for (const inner of poly.inners ?? []) {
    if (inner.length >= 3 && pointInRing(north, east, inner)) return false;
  }
  return true;
}

export function polygonsContainPoint(polygons: WaterPolygon[], north: number, east: number): boolean {
  return polygons.some((poly) => polygonContainsPoint(poly, north, east));
}

function ringBounds(ring: Array<[number, number]>): PolygonBounds {
  let minNorth = Infinity;
  let maxNorth = -Infinity;
  let minEast = Infinity;
  let maxEast = -Infinity;
  for (const [north, east] of ring) {
    if (north < minNorth) minNorth = north;
    if (north > maxNorth) maxNorth = north;
    if (east < minEast) minEast = east;
    if (east > maxEast) maxEast = east;
  }
  return { minNorth, maxNorth, minEast, maxEast };
}

/** Uniform NED grid over water polygon bounds. Built once at world load. */
export class WaterPolygonIndex {
  private readonly cellM: number;
  private readonly minNorth: number;
  private readonly minEast: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly cells: number[][];
  private readonly bounds: PolygonBounds[];
  private readonly colEdges: Array<Array<Array<[number, number, number, number]>>>;

  constructor(
    readonly polygons: WaterPolygon[],
    cellM = 64,
  ) {
    this.cellM = cellM;
    this.bounds = polygons.map((poly) => ringBounds(waterOuterRing(poly)));
    if (polygons.length === 0) {
      this.minNorth = 0;
      this.minEast = 0;
      this.cols = 1;
      this.rows = 1;
      this.cells = [[]];
      this.colEdges = [];
      return;
    }
    let minNorth = Infinity;
    let maxNorth = -Infinity;
    let minEast = Infinity;
    let maxEast = -Infinity;
    for (const bound of this.bounds) {
      minNorth = Math.min(minNorth, bound.minNorth);
      maxNorth = Math.max(maxNorth, bound.maxNorth);
      minEast = Math.min(minEast, bound.minEast);
      maxEast = Math.max(maxEast, bound.maxEast);
    }
    this.minNorth = minNorth;
    this.minEast = minEast;
    this.cols = Math.max(1, Math.ceil((maxEast - minEast) / cellM) + 1);
    this.rows = Math.max(1, Math.ceil((maxNorth - minNorth) / cellM) + 1);
    this.cells = Array.from({ length: this.cols * this.rows }, () => []);
    this.colEdges = polygons.map(() => Array.from({ length: this.cols }, () => []));
    for (let i = 0; i < polygons.length; i++) {
      const bound = this.bounds[i]!;
      const c0 = this.clampCol(bound.minEast);
      const c1 = this.clampCol(bound.maxEast);
      const r0 = this.clampRow(bound.minNorth);
      const r1 = this.clampRow(bound.maxNorth);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          this.cells[r * this.cols + c]!.push(i);
        }
      }
      const ring = waterOuterRing(polygons[i]!);
      for (let e = 0; e < ring.length; e++) {
        const a = ring[e]!;
        const b = ring[(e + 1) % ring.length]!;
        if (a[0] === b[0] && a[1] === b[1]) continue;
        const edge: [number, number, number, number] = [a[0], a[1], b[0], b[1]];
        const ec0 = this.clampCol(Math.min(a[1], b[1]));
        const ec1 = this.clampCol(Math.max(a[1], b[1]));
        for (let c = ec0; c <= ec1; c++) this.colEdges[i]![c]!.push(edge);
      }
    }
  }

  contains(north: number, east: number): boolean {
    if (this.polygons.length === 0) return false;
    const col = this.clampCol(east);
    const row = this.clampRow(north);
    const candidates = this.cells[row * this.cols + col]!;
    for (const index of candidates) {
      const bound = this.bounds[index]!;
      if (north < bound.minNorth || north > bound.maxNorth || east < bound.minEast || east > bound.maxEast) continue;
      if (!this.outerContains(index, north, east, col)) continue;
      const poly = this.polygons[index]!;
      if ((poly.inners ?? []).some((inner) => inner.length >= 3 && pointInRing(north, east, inner))) continue;
      return true;
    }
    return false;
  }

  private outerContains(index: number, north: number, east: number, col: number): boolean {
    let inside = false;
    for (const [n0, e0, n1, e1] of this.colEdges[index]![col]!) {
      const crosses = e0 > east !== e1 > east && north < ((n1 - n0) * (east - e0)) / (e1 - e0 + 0) + n0;
      if (crosses) inside = !inside;
    }
    return inside;
  }

  private clampCol(east: number): number {
    const col = Math.floor((east - this.minEast) / this.cellM);
    return Math.max(0, Math.min(this.cols - 1, col));
  }

  private clampRow(north: number): number {
    const row = Math.floor((north - this.minNorth) / this.cellM);
    return Math.max(0, Math.min(this.rows - 1, row));
  }
}

export function isWaterSurface(options: {
  elevationM: number;
  north: number;
  east: number;
  coastal: boolean;
  polygons: WaterPolygon[];
  index?: WaterPolygonIndex;
}): boolean {
  const inPolygon = options.index
    ? options.index.contains(options.north, options.east)
    : polygonsContainPoint(options.polygons, options.north, options.east);
  if (inPolygon) return true;
  return options.coastal && options.elevationM <= 0.25;
}
