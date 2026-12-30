import * as THREE from "three";
import type { SurfaceMaterial } from "../physics/types";
import { decodeTerrainBin, sampleTerrainHeight, type TerrainGrid } from "./terrainGrid";

export interface MaleconHeroData {
  promenade: Array<[number, number]>;
  road: Array<[number, number]>;
  sidewalk: Array<[number, number]>;
  beach: Array<[number, number]>;
  seawall: Array<[number, number]>;
  coast: Array<[number, number]>;
  deckM: number;
  props: Array<{ kind: string; north: number; east: number; authored: boolean }>;
  landmarks: Array<{
    id: string;
    kind: string;
    ring?: Array<[number, number]>;
    north?: number;
    east?: number;
    heightM: number;
    heightEstimated?: boolean;
  }>;
  backdrop: {
    peak: { lat: number; lon: number; elevationM: number };
    christ: { lat: number; lon: number; heightM: number };
    teleferico: Array<[number, number]>;
  };
}

export function pointInRing(north: number, east: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ni, ei] = ring[i]!;
    const [nj, ej] = ring[j]!;
    const crosses = ei > east !== ej > east && north < ((nj - ni) * (east - ei)) / (ej - ei) + ni;
    if (crosses) inside = !inside;
  }
  return inside;
}

export function heroMaterialAt(hero: MaleconHeroData, north: number, east: number, water: boolean): SurfaceMaterial {
  if (water) return "water";
  if (hero.beach.length > 2 && pointInRing(north, east, hero.beach)) return "sand";
  if (pointInRing(north, east, hero.road)) return "asphalt";
  if (pointInRing(north, east, hero.promenade) || pointInRing(north, east, hero.sidewalk)) return "concrete";
  return "grass";
}

function nedMesh(geometry: THREE.BufferGeometry, color: number, surface: string, material: SurfaceMaterial): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.86, metalness: 0.02 }));
  mesh.userData.surface = surface;
  mesh.userData.material = material;
  return mesh;
}

/** Visible balustrade top above the local promenade, shared by the art rail and the collider. */
export const SEAWALL_RAIL_TOP_M = 1.0;

function densifyLine(line: Array<[number, number]>, stepM: number): Array<[number, number]> {
  const dense: Array<[number, number]> = [];
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(span / stepM));
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      dense.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  if (line.length) dense.push(line[line.length - 1]!);
  return dense;
}

function miterOffset(dense: Array<[number, number]>, index: number, thickness: number, side: number): [number, number] {
  const point = dense[index]!;
  const prev = dense[Math.max(0, index - 1)]!;
  const next = dense[Math.min(dense.length - 1, index + 1)]!;
  const normal = (a: [number, number], b: [number, number]): [number, number] => {
    const dn = b[0] - a[0];
    const de = b[1] - a[1];
    const len = Math.hypot(dn, de) || 1;
    return [(de / len) * side, (-dn / len) * side];
  };
  const n1 = index === 0 ? normal(point, next) : normal(prev, point);
  const n2 = index === dense.length - 1 ? normal(prev, point) : normal(point, next);
  let mn = n1[0] + n2[0];
  let me = n1[1] + n2[1];
  const mlen = Math.hypot(mn, me) || 1;
  mn /= mlen;
  me /= mlen;
  const denom = mn * n2[0] + me * n2[1];
  // Clamp the miter so a sharp corner stays inside the 0.3 m face tolerance.
  let scale = Math.abs(denom) < 0.2 ? thickness : thickness / denom;
  if (scale > 0.28) scale = 0.28;
  if (scale < -0.28) scale = -0.28;
  return [point[0] + mn * scale, point[1] + me * scale];
}

function wallGeometry(line: Array<[number, number]>, grid: TerrainGrid, _dropM: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  // Half-thickness stays inside the 0.3 m face tolerance around the visible wall.
  const dense = densifyLine(line, 0.5);
  // The Puntilla hairpin folds back within 0.2 m. Keep each face on its own leg.
  const thicknessAt = dense.map((point, index) => {
    let gap = Infinity;
    for (let j = 0; j < dense.length - 1; j++) {
      if (Math.abs(j - index) <= 2 || Math.abs(j + 1 - index) <= 2) continue;
      const a = dense[j]!;
      const b = dense[j + 1]!;
      const dn = b[0] - a[0];
      const de = b[1] - a[1];
      const len2 = dn * dn + de * de || 1;
      const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dn + (point[1] - a[1]) * de) / len2));
      gap = Math.min(gap, Math.hypot(point[0] - (a[0] + dn * t), point[1] - (a[1] + de * t)));
    }
    return Math.min(0.22, Math.max(0.04, gap * 0.35));
  });
  const left = dense.map((_, index) => miterOffset(dense, index, thicknessAt[index]!, 1));
  const right = dense.map((_, index) => miterOffset(dense, index, thicknessAt[index]!, -1));
  const bottom = grid.originElev + 1.5;
  for (let i = 0; i < dense.length - 1; i++) {
    const a = dense[i]!;
    const b = dense[i + 1]!;
    const ha = sampleTerrainHeight(grid, a[0], a[1]) ?? grid.originElev;
    const hb = sampleTerrainHeight(grid, b[0], b[1]) ?? grid.originElev;
    const topA = grid.originElev - (ha + SEAWALL_RAIL_TOP_M);
    const topB = grid.originElev - (hb + SEAWALL_RAIL_TOP_M);
    const corners = [left[i]!, right[i]!, right[i + 1]!, left[i + 1]!];
    const tops = [topA, topA, topB, topB];
    const base = positions.length / 3;
    for (let c = 0; c < 4; c++) positions.push(corners[c]![0], corners[c]![1], tops[c]!);
    for (const corner of corners) positions.push(corner[0], corner[1], bottom);
    const faces = [
      [0, 1, 4, 1, 5, 4],
      [1, 2, 5, 2, 6, 5],
      [2, 3, 6, 3, 7, 6],
      [3, 0, 7, 0, 4, 7],
      [0, 2, 1, 0, 3, 2],
      [4, 5, 6, 4, 6, 7],
    ];
    for (const face of faces) for (const index of face) indices.push(base + index);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function fortWallGeometry(ring: Array<[number, number]>, grid: TerrainGrid, heightM: number): THREE.BufferGeometry {
  const open = ring[0] && ring[ring.length - 1] && ring[0][0] === ring[ring.length - 1]![0] ? ring.slice(0, -1) : ring;
  let area = 0;
  for (let i = 0; i < open.length; i++) {
    const [n0, e0] = open[i]!;
    const [n1, e1] = open[(i + 1) % open.length]!;
    area += e0 * n1 - e1 * n0;
  }
  const outward = area >= 0 ? 1 : -1;
  const thickness = 1.2;
  const positions: number[] = [];
  const indices: number[] = [];
  let ground = Infinity;
  for (const [north, east] of open) ground = Math.min(ground, sampleTerrainHeight(grid, north, east) ?? grid.originElev);
  const top = grid.originElev - ground - heightM;
  const bottom = grid.originElev - ground + 0.4;
  for (let i = 0; i < open.length; i++) {
    const a = open[i]!;
    const b = open[(i + 1) % open.length]!;
    const dn = b[0] - a[0];
    const de = b[1] - a[1];
    const len = Math.hypot(dn, de) || 1;
    const nn = outward * (de / len) * thickness;
    const ne = outward * (-dn / len) * thickness;
    const corners = [
      [a[0], a[1]],
      [b[0], b[1]],
      [b[0] + nn, b[1] + ne],
      [a[0] + nn, a[1] + ne],
    ];
    const base = positions.length / 3;
    for (const [north, east] of corners) positions.push(north!, east!, top);
    for (const [north, east] of corners) positions.push(north!, east!, bottom);
    // Vertical faces only. A roof-height cap outside the footprint would lift a drone onto the wall.
    const faces = [0, 1, 4, 1, 5, 4, 1, 2, 5, 2, 6, 5, 2, 3, 6, 3, 7, 6, 3, 0, 7, 0, 4, 7];
    for (const index of faces) indices.push(base + index);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function extrudeRing(ring: Array<[number, number]>, grid: TerrainGrid, heightM: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const open = ring[0] && ring[ring.length - 1] && ring[0][0] === ring[ring.length - 1]![0] ? ring.slice(0, -1) : ring;
  let ground = Infinity;
  for (const [north, east] of open) ground = Math.min(ground, sampleTerrainHeight(grid, north, east) ?? grid.originElev);
  const baseDown = grid.originElev - ground;
  const roofDown = baseDown - heightM;
  for (const [north, east] of open) positions.push(north, east, baseDown);
  for (const [north, east] of open) positions.push(north, east, roofDown);
  const n = open.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    indices.push(i, j, n + i, j, n + j, n + i);
  }
  const contour = open.map(([north, east]) => new THREE.Vector2(east, north));
  const roofStart = positions.length / 3;
  for (const [north, east] of open) positions.push(north, east, roofDown);
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  for (const face of faces) {
    indices.push(roofStart + face[0]!, roofStart + face[1]!, roofStart + face[2]!);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function cylinder(north: number, east: number, down: number, radius: number, height: number): THREE.BufferGeometry {
  const geometry = new THREE.CylinderGeometry(radius, radius, height, 8);
  geometry.rotateX(Math.PI / 2);
  geometry.translate(north, east, down - height / 2);
  return geometry;
}

export function buildMaleconHero(
  hero: MaleconHeroData,
  grid: TerrainGrid,
  backdrop: TerrainGrid | null,
  playable?: { minNorth: number; maxNorth: number; minEast: number; maxEast: number },
  isWater: (north: number, east: number) => boolean = () => false,
): { visual: THREE.Group; collision: THREE.Group } {
  const visual = new THREE.Group();
  visual.name = "malecon-hero";
  const collision = new THREE.Group();
  collision.name = "malecon-hero-collision";

  const seawall = nedMesh(wallGeometry(hero.seawall, grid, 3.2), 0xcfc3a8, "landmark", "rock");
  seawall.name = "malecon-seawall";
  visual.add(seawall);
  collision.add(seawall.clone());

  const fort = hero.landmarks.find((item) => item.kind === "fort");
  if (fort?.ring) {
    const mesh = nedMesh(extrudeRing(fort.ring, grid, fort.heightM), 0xd8c7a4, "landmark", "landmark");
    mesh.name = "landmark-fortaleza";
    visual.add(mesh);
    collision.add(mesh.clone());
    const walls = nedMesh(fortWallGeometry(fort.ring, grid, fort.heightM), 0xd8c7a4, "landmark", "landmark");
    walls.name = "landmark-fortaleza-walls";
    walls.visible = false;
    collision.add(walls);
  }
  const light = hero.landmarks.find((item) => item.kind === "lighthouse");
  if (light?.north !== undefined && light.east !== undefined) {
    const ground = sampleTerrainHeight(grid, light.north, light.east) ?? grid.originElev;
    const mesh = nedMesh(cylinder(light.north, light.east, grid.originElev - ground, 2.2, light.heightM), 0xf2efe6, "landmark", "landmark");
    mesh.name = "landmark-lighthouse";
    visual.add(mesh);
    collision.add(mesh.clone());
  }

  const palmTrunk = new THREE.CylinderGeometry(0.35, 0.4, 6, 6);
  palmTrunk.rotateX(Math.PI / 2);
  const palmCrown = new THREE.SphereGeometry(1.8, 6, 5);
  const lamp = new THREE.CylinderGeometry(0.12, 0.12, 5, 6);
  lamp.rotateX(Math.PI / 2);
  const bench = new THREE.BoxGeometry(1.6, 0.5, 0.45);
  const palms = hero.props.filter((prop) => prop.kind === "palm");
  const lamps = hero.props.filter((prop) => prop.kind === "lamp");
  const benches = hero.props.filter((prop) => prop.kind === "bench");
  const addInstances = (items: typeof palms, geometry: THREE.BufferGeometry, color: number, yLift: number, name: string) => {
    if (items.length === 0) return;
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.8 }), items.length);
    const dummy = new THREE.Object3D();
    items.forEach((prop, index) => {
      const height = sampleTerrainHeight(grid, prop.north, prop.east) ?? grid.originElev;
      dummy.position.set(prop.north, prop.east, grid.originElev - height - yLift);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    });
    mesh.name = name;
    visual.add(mesh);
  };
  addInstances(palms, palmTrunk, 0x8a6232, 3, "hero-palm-trunk");
  addInstances(palms, palmCrown, 0x2f7a3a, 6.4, "hero-palm-crown");
  addInstances(lamps, lamp, 0x33383c, 2.5, "hero-lamp");
  addInstances(benches, bench, 0x6b4a2e, 0.3, "hero-bench");

  const addColliderInstances = (items: typeof palms, radius: number, heightM: number, name: string) => {
    if (items.length === 0) return;
    const geometry = new THREE.CylinderGeometry(radius, radius, heightM, 6);
    geometry.rotateX(Math.PI / 2);
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), items.length);
    const dummy = new THREE.Object3D();
    items.forEach((prop, index) => {
      const height = sampleTerrainHeight(grid, prop.north, prop.east) ?? grid.originElev;
      dummy.position.set(prop.north, prop.east, grid.originElev - height - heightM / 2);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    });
    mesh.name = name;
    mesh.userData.surface = "prop";
    mesh.userData.material = name.includes("palm") ? "wood" : "concrete";
    collision.add(mesh);
  };
  addColliderInstances(palms, 0.35, 6, "palm-trunk");
  addColliderInstances(lamps, 0.12, 5, "lamp-post");

  if (backdrop) {
    const positions: number[] = [];
    const indices: number[] = [];
    const waterFlags: boolean[] = [];
    const step = 2;
    const cols = Math.floor((backdrop.cols - 1) / step) + 1;
    const rows = Math.floor((backdrop.rows - 1) / step) + 1;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const north = backdrop.minNorth + r * step * backdrop.cellM;
        const east = backdrop.minEast + c * step * backdrop.cellM;
        const height = sampleTerrainHeight(backdrop, north, east) ?? 0;
        const insidePlayable =
          playable &&
          north >= playable.minNorth &&
          north <= playable.maxNorth &&
          east >= playable.minEast &&
          east <= playable.maxEast;
        const local = insidePlayable ? sampleTerrainHeight(grid, north, east) : null;
        // Outside the detailed heightfield the backdrop is the ground, so draw it at its own height.
        // Inside the heightfield the coarse mesh stays underneath the playable surface.
        let drawn = local === null ? height : Math.min(height, local, local <= 0.2 ? -0.4 : local) - 1.5;
        if (isWater(north, east)) drawn = Math.min(drawn, -0.6);
        positions.push(north, east, backdrop.originElev - drawn);
        waterFlags.push(isWater(north, east));
      }
    }
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const i = r * cols + c;
        const tri = [i, i + 1, i + cols, i + 1, i + cols + 1, i + cols];
        indices.push(...tri);
        // A triangle that touches water cannot interpolate a land vertex up over the sea.
        for (const corner of [tri.slice(0, 3), tri.slice(3, 6)]) {
          const north = corner.reduce((sum, index) => sum + positions[index * 3]!, 0) / 3;
          const east = corner.reduce((sum, index) => sum + positions[index * 3 + 1]!, 0) / 3;
          if (!corner.some((index) => waterFlags[index]) && !isWater(north, east)) continue;
          for (const index of corner) {
            const down = positions[index * 3 + 2]!;
            const height = backdrop.originElev - down;
            if (height > -0.6) positions[index * 3 + 2] = backdrop.originElev + 0.6;
          }
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = nedMesh(geometry, 0x3f6a45, "terrain", "grass");
    mesh.name = "malecon-backdrop";
    visual.add(mesh);

    if (hero.backdrop.teleferico.length > 1) {
      const cable = hero.backdrop.teleferico.map(([north, east]) => {
        const height = sampleTerrainHeight(backdrop, north, east) ?? 200;
        return new THREE.Vector3(north, east, backdrop.originElev - height - 8);
      });
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(cable),
        new THREE.LineBasicMaterial({ color: 0x222222 }),
      );
      line.name = "teleferico";
      visual.add(line);
    }
  }

  return { visual, collision };
}

export function decodeBackdrop(buffer: ArrayBuffer): TerrainGrid {
  return decodeTerrainBin(buffer);
}

export async function createHeroWater(
  coast: Array<[number, number]>,
  originElev: number,
  sunDirection: THREE.Vector3,
): Promise<THREE.Mesh | null> {
  try {
    const { Water } = await import("three/examples/jsm/objects/Water.js");
    const geometry = new THREE.PlaneGeometry(7200, 8600, 1, 1);
    const water = new Water(geometry, {
      textureWidth: 256,
      textureHeight: 256,
      waterNormals: makeNormalTexture(),
      sunDirection,
      sunColor: 0xfff2d0,
      waterColor: 0x0b4f6c,
      distortionScale: 1.4,
      fog: false,
    });
    water.rotation.x = -Math.PI / 2;
    // Visual sea plane at 0 m MSL. NED down of sea level is the origin elevation.
    water.position.set(0, -originElev, 0);
    water.userData.surface = "water";
    water.userData.material = "water";
    water.name = "malecon-sea";
    void coast;
    return water;
  } catch {
    return null;
  }
}

function makeNormalTexture(): THREE.Texture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = 128 + Math.round(18 * Math.sin(x * 0.4));
      data[i + 1] = 128 + Math.round(18 * Math.cos(y * 0.35));
      data[i + 2] = 255;
      data[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}
