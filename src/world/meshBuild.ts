import * as THREE from "three";
import { sampleTerrainHeight, type TerrainGrid } from "./terrainGrid";

export interface BuildingFootprint {
  id: string;
  heightM: number;
  ring: Array<[number, number]>;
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

/** Force a counter-clockwise ring in the east/north plane, without a repeated closing vertex. */
export function normalizeRingCcw(ring: Array<[number, number]>): Array<[number, number]> {
  const open = closeRing(ring);
  if (open.length < 3) return open;
  if (ringSignedAreaEastNorth(open) < 0) open.reverse();
  return open;
}

export function buildTerrainChunk(grid: TerrainGrid, minN: number, minE: number, size: number): THREE.Mesh {
  const cell = grid.cellM;
  const cols = Math.ceil(size / cell) + 1;
  const rows = Math.ceil(size / cell) + 1;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r < rows; r++) {
    const north = minN + r * cell;
    for (let c = 0; c < cols; c++) {
      const east = minE + c * cell;
      const height = sampleTerrainHeight(grid, north, east) ?? grid.originElev;
      positions.push(north, east, grid.originElev - height);
    }
  }
  // Winding chosen so the NED normal points toward -Down (up). After the NED
  // render basis, that normal points toward +Y and the ground is visible from above.
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const i = r * cols + c;
      indices.push(i, i + 1, i + cols, i + 1, i + cols + 1, i + cols);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ color: 0x6d7f58, roughness: 0.95, metalness: 0 });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

export function buildBuildingsMesh(buildings: BuildingFootprint[], grid: TerrainGrid): THREE.Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const building of buildings) {
    const ring = normalizeRingCcw(building.ring);
    if (ring.length < 3) continue;
    const baseHeights = ring.map(([north, east]) => sampleTerrainHeight(grid, north, east) ?? grid.originElev);
    const ground = Math.min(...baseHeights);
    const baseDown = grid.originElev - ground;
    const roofDown = baseDown - building.heightM;
    const start = positions.length / 3;
    for (const [north, east] of ring) positions.push(north, east, baseDown);
    for (const [north, east] of ring) positions.push(north, east, roofDown);
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const b0 = start + i;
      const b1 = start + j;
      const t0 = start + n + i;
      const t1 = start + n + j;
      // CCW ring: outward wall normal points away from the interior.
      indices.push(b0, b1, t0, b1, t1, t0);
    }
    for (let i = 1; i < n - 1; i++) {
      // Roof faces up (-Down).
      indices.push(start + n, start + n + i, start + n + i + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({ color: 0xb7aa98, roughness: 0.85, metalness: 0.02 });
  return new THREE.Mesh(geometry, material);
}

/** Average face normal in NED. */
export function faceNormalNed(
  positions: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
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
