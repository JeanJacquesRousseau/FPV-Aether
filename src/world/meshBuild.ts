import * as THREE from "three";
import { sampleTerrainHeight, type TerrainGrid } from "./terrainGrid";

export interface BuildingFootprint {
  id: string;
  heightM: number;
  ring: Array<[number, number]>;
  holes?: Array<Array<[number, number]>>;
  material?: "grass" | "asphalt" | "concrete" | "wood" | "snow" | "sand" | "rock" | "building" | "landmark" | "water";
  tags?: Record<string, string>;
  facade?: string;
  roof?: string;
  roofColour?: string;
  levels?: number;
}

/** Signed area in the (east, north) plane. Positive means counter-clockwise. */
export function ringSignedAreaEastNorth(ring: Array<[number, number]>): number {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const [n0, e0] = ring[i]!;
    const [n1, e1] = ring[(i + 1) % ring.length]!;
    area += e0 * n1 - e1 * n0;
  }
  return area / 2;
}

export function closeRing(ring: Array<[number, number]>): Array<[number, number]> {
  if (ring.length === 0) return ring;
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  const closed = first[0] === last[0] && first[1] === last[1] ? ring.slice(0, -1) : ring.slice();
  return closed;
}

function samePoint(a: [number, number], b: [number, number], eps = 1e-4): boolean {
  return Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;
}

function crossEastNorth(a: [number, number], b: [number, number], c: [number, number]): number {
  return (b[1] - a[1]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[1] - b[1]);
}

/** Drop consecutive duplicates and nearly collinear vertices that make degenerate roof ears. */
export function cleanBuildingRing(ring: Array<[number, number]>): Array<[number, number]> {
  const open = closeRing(ring);
  const unique: Array<[number, number]> = [];
  for (const point of open) {
    if (unique.length === 0 || !samePoint(unique[unique.length - 1]!, point)) unique.push(point);
  }
  if (unique.length >= 2 && samePoint(unique[0]!, unique[unique.length - 1]!)) unique.pop();
  let cleaned = unique;
  let changed = true;
  while (changed && cleaned.length >= 3) {
    changed = false;
    const next: Array<[number, number]> = [];
    for (let i = 0; i < cleaned.length; i++) {
      const prev = cleaned[(i + cleaned.length - 1) % cleaned.length]!;
      const curr = cleaned[i]!;
      const after = cleaned[(i + 1) % cleaned.length]!;
      if (Math.abs(crossEastNorth(prev, curr, after)) <= 1e-3) {
        changed = true;
        continue;
      }
      next.push(curr);
    }
    cleaned = next;
  }
  return cleaned;
}

/** Force a counter-clockwise ring in the east/north plane, without a repeated closing vertex. */
export function normalizeRingCcw(ring: Array<[number, number]>): Array<[number, number]> {
  const open = cleanBuildingRing(ring);
  if (open.length < 3) return open;
  if (ringSignedAreaEastNorth(open) < 0) open.reverse();
  return open;
}

export function buildTerrainChunk(grid: TerrainGrid, minN: number, minE: number, size: number): THREE.Mesh {
  const mesh = buildTerrainSurfaces(grid, minN, minE, size, () => false).land;
  if (!mesh) throw new Error("terrain chunk produced no triangles");
  return mesh;
}

export interface TerrainSurfaceDetail {
  /** Shoreline triangles split while mixed land/water, up to this depth. */
  mixedDepth?: number;
  /** Dry triangles split while the centre bends away from the corners. */
  bentDepth?: number;
}

export function buildTerrainSurfaces(
  grid: TerrainGrid,
  minN: number,
  minE: number,
  size: number,
  isWater: (north: number, east: number, elevationM: number) => boolean,
  cellDivisor = 1,
  detail: TerrainSurfaceDetail = {},
): { land: THREE.Mesh | null; water: THREE.Mesh | null } {
  // A divisor of 4 keeps the rendered plane within 0.1 m of the bilinear heightfield.
  // Land and water share one classified grid so shoreline tests run once.
  const mixedDepth = detail.mixedDepth ?? 6;
  const bentDepth = detail.bentDepth ?? 3;
  const cell = grid.cellM / cellDivisor;
  const cols = Math.ceil(size / cell) + 1;
  const rows = Math.ceil(size / cell) + 1;
  const norths: number[] = [];
  const easts: number[] = [];
  const heights: number[] = [];
  const waterAt: boolean[] = [];
  const cache = new Map<string, boolean>();
  const wetAt = (north: number, east: number, height: number) => {
    const key = `${north.toFixed(3)},${east.toFixed(3)}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const wet = isWater(north, east, height);
    cache.set(key, wet);
    return wet;
  };
  for (let r = 0; r < rows; r++) {
    const north = minN + r * cell;
    for (let c = 0; c < cols; c++) {
      const east = minE + c * cell;
      const height = sampleTerrainHeight(grid, north, east) ?? grid.originElev;
      norths.push(north);
      easts.push(east);
      heights.push(height);
      waterAt.push(wetAt(north, east, height));
    }
  }
  const landIndex: number[] = [];
  const waterIndex: number[] = [];
  const addVertex = (north: number, east: number) => {
    const height = sampleTerrainHeight(grid, north, east) ?? grid.originElev;
    norths.push(north);
    easts.push(east);
    heights.push(height);
    waterAt.push(wetAt(north, east, height));
    return norths.length - 1;
  };
  const emit = (ia: number, ib: number, ic: number, depth: number) => {
    const north = (norths[ia]! + norths[ib]! + norths[ic]!) / 3;
    const east = (easts[ia]! + easts[ib]! + easts[ic]!) / 3;
    const height = sampleTerrainHeight(grid, north, east) ?? grid.originElev;
    const centreWet = wetAt(north, east, height);
    const midWet = (a: number, b: number) => {
      const midNorth = (norths[a]! + norths[b]!) / 2;
      const midEast = (easts[a]! + easts[b]!) / 2;
      const midHeight = sampleTerrainHeight(grid, midNorth, midEast) ?? grid.originElev;
      return wetAt(midNorth, midEast, midHeight);
    };
    // Corners can agree while the shore still crosses the triangle interior.
    const mixed =
      waterAt[ia] !== waterAt[ib] ||
      waterAt[ib] !== waterAt[ic] ||
      centreWet !== waterAt[ia] ||
      midWet(ia, ib) !== waterAt[ia] ||
      midWet(ib, ic) !== waterAt[ib] ||
      midWet(ic, ia) !== waterAt[ic];
    const cornerHeight = (heights[ia]! + heights[ib]! + heights[ic]!) / 3;
    const bent = !centreWet && Math.abs(height - cornerHeight) > 0.04;
    if ((mixed && depth < mixedDepth) || (bent && depth < bentDepth)) {
      const mid = (a: number, b: number) => addVertex((norths[a]! + norths[b]!) / 2, (easts[a]! + easts[b]!) / 2);
      const ab = mid(ia, ib);
      const bc = mid(ib, ic);
      const ca = mid(ic, ia);
      emit(ia, ab, ca, depth + 1);
      emit(ab, ib, bc, depth + 1);
      emit(ca, bc, ic, depth + 1);
      emit(ab, bc, ca, depth + 1);
      return;
    }
    if (centreWet) waterIndex.push(ia, ib, ic);
    else landIndex.push(ia, ib, ic);
  };
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i = r * cols + c;
      emit(i, i + 1, i + cols, 0);
      emit(i + 1, i + cols + 1, i + cols, 0);
    }
  }
  const meshFor = (surface: "land" | "water", indices: number[]) => {
    if (indices.length === 0) return null;
    const positions: number[] = [];
    for (let i = 0; i < norths.length; i++) {
      // Water stays flat at sea level even when a shoreline triangle still owns a dry corner.
      positions.push(norths[i]!, easts[i]!, surface === "water" ? grid.originElev : grid.originElev - heights[i]!);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const uvs: number[] = [];
    for (let i = 0; i < norths.length; i++) uvs.push(easts[i]! / 8, norths[i]! / 8);
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const material =
      surface === "water"
        ? new THREE.MeshStandardMaterial({ color: 0x2f6f8f, roughness: 0.18, metalness: 0.04, name: "water" })
        : new THREE.MeshStandardMaterial({ color: 0x6d7f58, roughness: 0.95, metalness: 0, name: "terrain" });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.userData.surface = surface === "water" ? "water" : "terrain";
    return mesh;
  };
  return { land: meshFor("land", landIndex), water: meshFor("water", waterIndex) };
}

export function buildBuildingsMesh(buildings: BuildingFootprint[], grid: TerrainGrid): THREE.Mesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const palette = ["#E7C7B4", "#E4D3A2", "#C9D7C2", "#C5D5E4", "#E6DCC8", "#D7B7A4", "#E8B7C4", "#D9C4A0"];
  const paint = (hex: string, count: number) => {
    const color = new THREE.Color(hex);
    for (let i = 0; i < count; i++) colors.push(color.r, color.g, color.b);
  };
  for (const building of buildings) {
    const ring = normalizeRingCcw(building.ring);
    if (ring.length < 3) continue;
    const holes = (building.holes ?? [])
      .map((hole) => {
        const open = normalizeRingCcw(hole);
        open.reverse();
        return open;
      })
      .filter((hole) => hole.length >= 3);
    const baseHeights = ring.map(([north, east]) => sampleTerrainHeight(grid, north, east) ?? grid.originElev);
    const ground = Math.min(...baseHeights);
    const baseDown = grid.originElev - ground;
    const roofDown = baseDown - building.heightM;
    const start = positions.length / 3;
    const tint = building.facade ?? palette[Math.abs(Math.round(ring[0]![0] * 3 + ring[0]![1] * 5)) % palette.length]!;
    for (const [north, east] of ring) positions.push(north, east, baseDown);
    for (const [north, east] of ring) positions.push(north, east, roofDown);
    paint(tint, ring.length * 2);
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const b0 = start + i;
      const b1 = start + j;
      const t0 = start + n + i;
      const t1 = start + n + j;
      indices.push(b0, b1, t0, b1, t1, t0);
    }
    const roofStart = positions.length / 3;
    const contour = ring.map(([north, east]) => new THREE.Vector2(east, north));
    const holeVectors = holes.map((hole) => hole.map(([north, east]) => new THREE.Vector2(east, north)));
    for (const [north, east] of ring) positions.push(north, east, roofDown);
    paint("#8C3B2B", ring.length);
    for (const hole of holes) {
      for (const [north, east] of hole) positions.push(north, east, roofDown);
      paint("#8C3B2B", hole.length);
    }
    const faces = THREE.ShapeUtils.triangulateShape(contour, holeVectors);
    for (const face of faces) {
      let ia = roofStart + face[0]!;
      let ib = roofStart + face[1]!;
      let ic = roofStart + face[2]!;
      const area = triangleSignedAreaEastNorth(positions, ia, ib, ic);
      if (Math.abs(area) < 1e-3) continue;
      // CCW in the east/north plane gives NED normal.z < 0, which is +Y in render.
      if (area < 0) {
        const swap = ib;
        ib = ic;
        ic = swap;
      }
      if (float32RoofArea(positions, ia, ib, ic) <= 1e-4) continue;
      indices.push(ia, ib, ic);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.surface = "building";
  mesh.userData.material = buildings[0]?.material ?? "concrete";
  return mesh;
}

function float32RoofArea(positions: number[], ia: number, ib: number, ic: number): number {
  const na = Math.fround(positions[ia * 3]!);
  const ea = Math.fround(positions[ia * 3 + 1]!);
  const nb = Math.fround(positions[ib * 3]!);
  const eb = Math.fround(positions[ib * 3 + 1]!);
  const nc = Math.fround(positions[ic * 3]!);
  const ec = Math.fround(positions[ic * 3 + 1]!);
  return (eb - ea) * (nc - na) - (nb - na) * (ec - ea);
}

function triangleSignedAreaEastNorth(positions: number[], ia: number, ib: number, ic: number): number {
  const na = positions[ia * 3]!;
  const ea = positions[ia * 3 + 1]!;
  const nb = positions[ib * 3]!;
  const eb = positions[ib * 3 + 1]!;
  const nc = positions[ic * 3]!;
  const ec = positions[ic * 3 + 1]!;
  return (eb - ea) * (nc - na) - (nb - na) * (ec - ea);
}

/** Average face normal in NED. */
export function faceNormalNed(
  positions: { getX(index: number): number; getY(index: number): number; getZ(index: number): number },
  ia: number,
  ib: number,
  ic: number,
): { x: number; y: number; z: number } {
  const ax = positions.getX(ia);
  const ay = positions.getY(ia);
  const az = positions.getZ(ia);
  const bx = positions.getX(ib);
  const by = positions.getY(ib);
  const bz = positions.getZ(ib);
  const cx = positions.getX(ic);
  const cy = positions.getY(ic);
  const cz = positions.getZ(ic);
  const e1 = { x: bx - ax, y: by - ay, z: bz - az };
  const e2 = { x: cx - ax, y: cy - ay, z: cz - az };
  return {
    x: e1.y * e2.z - e1.z * e2.y,
    y: e1.z * e2.x - e1.x * e2.z,
    z: e1.x * e2.y - e1.y * e2.x,
  };
}
