import * as THREE from "three";
import { assetUrl } from "../assetUrl";
import { geoToNed } from "../coords/geo";
import { fortPlatformHeights, pointInRing, SEAWALL_RAIL_TOP_M, type MaleconHeroData } from "./maleconHero";
import type { SurfaceWay } from "./surfaceMaterial";
import { sampleTerrainHeight, type TerrainGrid } from "./terrainGrid";

const ORIGIN = { lat: 19.804147, lon: -70.695883, elevationM: 9.5 };
const TEXTURE_ROOT = "/maps/puerto-plata/textures";

/**
 * Visual-only Malecón dressing. Collision stays on the hero proxies.
 * Textures are CC0 Poly Haven and ambientCG colour maps, lazy-loaded with this module
 * so the three vendor chunk does not grow.
 */
export async function dressMalecon(
  hero: MaleconHeroData,
  grid: TerrainGrid,
  backdrop: TerrainGrid | null,
  isWater: (north: number, east: number) => boolean = () => false,
  buildings: Array<{ ring: Array<[number, number]>; heightM: number; facade?: string }> = [],
  ways: SurfaceWay[] = [],
  maxAnisotropy = 8,
): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = "malecon-art";
  artBackdrop = backdrop;
  const textures = await loadTextures(maxAnisotropy);
  hidePlaceholders(group);
  group.userData.grass = textures.grass ?? null;
  group.userData.plaster = textures.plaster ?? null;

  // concrete_tiles_02 has six pavers across the map. 5.4 m keeps each tile about 0.9 m.
  const tile = material(textures.tile ?? textures.concrete ?? null, 0xcfc6b8, 5.4);
  tile.color.set("#FFFFFF");
  tile.roughness = 0.9;
  const roadMat = material(textures.asphalt ?? null, 0x4a4d52, 6);
  roadMat.polygonOffset = true;
  roadMat.polygonOffsetFactor = -2;
  roadMat.polygonOffsetUnits = -2;
  group.add(fillRing(hero.road, grid, 0.05, roadMat, "art-road", 4.5, 4));
  tile.polygonOffset = true;
  tile.polygonOffsetFactor = -2;
  tile.polygonOffsetUnits = -2;
  // The settled FPV camera sits about 7 cm above the terrain. A 6 cm lift put the paving
  // inside the 1 cm near plane, so the bottom of the frame clipped to the grass below.
  group.add(fillRing(hero.promenade, grid, 0.02, tile, "art-promenade", 3.5, 5));
  group.add(fillRing(hero.sidewalk, grid, 0.04, material(textures.concrete ?? null, 0xd8d0c4, 2.4), "art-sidewalk"));
  group.add(kerbs(hero.promenade, grid));
  group.add(osmRoads(ways, grid, hero, textures.asphalt ?? null, textures.concrete ?? null));
  group.add(seawallSkin(hero.seawall, grid, textures.fort ?? null));
  group.add(balustrade(hero.seawall, grid));
  group.add(palms(hero, grid, isWater));
  group.add(facades(buildings, grid, hero.road));
  group.add(lamps(hero, grid));
  group.add(benches(hero, grid));
  group.add(fortArt(hero, grid, textures.fort ?? null, isWater));
  group.add(lighthouseArt(hero, grid, textures.plaster ?? null));
  group.add(amphitheatreArt(hero, grid, textures.plaster ?? null, isWater));
  group.add(luperonArt(grid));
  group.add(boats(grid));
  if (backdrop) group.add(backdropArt(hero, backdrop));
  return group;
}

function hidePlaceholders(group: THREE.Group): void {
  group.userData.hide = [
    "hero-palm-trunk",
    "hero-palm-crown",
    "hero-lamp",
    "hero-bench",
    "landmark-fortaleza",
    "landmark-lighthouse",
    "malecon-seawall",
  ];
}

async function loadTextures(maxAnisotropy: number): Promise<Record<string, THREE.Texture | null>> {
  if (typeof document === "undefined") {
    return { asphalt: null, concrete: null, sand: null, fort: null, plaster: null, grass: null, tile: null };
  }
  const loader = new THREE.TextureLoader();
  const load = (name: string) =>
    new Promise<THREE.Texture | null>((resolve) => {
      loader.load(
        assetUrl(`${TEXTURE_ROOT}/${name}.webp`),
        (texture) => {
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.wrapS = THREE.RepeatWrapping;
          texture.wrapT = THREE.RepeatWrapping;
          texture.anisotropy = name === "concrete_tiles_02" ? maxAnisotropy : Math.min(8, maxAnisotropy);
          if (name === "concrete_tiles_02") {
            // Grazing chase views need mipmaps plus the renderer's max anisotropy to keep the joints.
            texture.generateMipmaps = true;
            texture.minFilter = THREE.LinearMipmapLinearFilter;
            texture.magFilter = THREE.LinearFilter;
            // The CC0 grout is only a few texels wide. At the settled chase height those
            // joints collapse into the tile colour, so widen them to about 6 cm.
            widenTileJoints(texture);
          }
          resolve(texture);
        },
        undefined,
        () => resolve(null),
      );
    });
  const [asphalt, concrete, sand, fort, plaster, grass, tile] = await Promise.all([
    load("asphalt_03"),
    load("brushed_concrete_03"),
    load("coast_sand_01"),
    load("coral_fort_wall_01"),
    load("plaster_001"),
    load("leafy_grass"),
    load("concrete_tiles_02"),
  ]);
  void sand;
  return { asphalt, concrete, sand, fort, plaster, grass, tile };
}

/**
 * Widen the long grout lines of concrete_tiles_02. Speckles stay put.
 * 1024 px covers 5.4 m, so a 6 px radius is about a 6 cm joint.
 */
function widenTileJoints(texture: THREE.Texture): void {
  const image = texture.image as { width?: number; height?: number } | undefined;
  if (!image?.width || !image.height || typeof document === "undefined") return;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  ctx.drawImage(image as CanvasImageSource, 0, 0);
  const src = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const w = canvas.width;
  const h = canvas.height;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    lum[i] = (src.data[o]! + src.data[o + 1]! + src.data[o + 2]!) / 3;
  }
  const dark = (x: number, y: number) => lum[((y + h) % h) * w + ((x + w) % w)]! < 88;
  const joint = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!dark(x, y)) continue;
      let row = 0;
      let col = 0;
      for (let k = -8; k <= 8; k++) {
        if (dark(x + k, y)) row++;
        if (dark(x, y + k)) col++;
      }
      if (row >= 10 || col >= 10) joint[y * w + x] = 1;
    }
  }
  const radius = 6;
  const wide = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (joint[y * w + x] !== 1) continue;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dy * dy > radius * radius) continue;
          wide[((y + dy + h) % h) * w + ((x + dx + w) % w)] = 1;
        }
      }
    }
  }
  const out = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (wide[y * w + x] === 1) {
        out.data[o] = 36;
        out.data[o + 1] = 32;
        out.data[o + 2] = 28;
      } else {
        out.data[o] = src.data[o]!;
        out.data[o + 1] = src.data[o + 1]!;
        out.data[o + 2] = src.data[o + 2]!;
      }
      out.data[o + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  texture.image = canvas;
  texture.needsUpdate = true;
}

function material(texture: THREE.Texture | null, color: number, tileM: number): THREE.MeshStandardMaterial {
  const map = texture?.clone() ?? null;
  if (map) {
    map.repeat.set(1 / tileM, 1 / tileM);
    map.anisotropy = texture?.anisotropy ?? map.anisotropy;
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
  }
  return new THREE.MeshStandardMaterial({ color: map ? 0xffffff : color, map, roughness: 0.86, metalness: 0.02 });
}

let artBackdrop: TerrainGrid | null = null;

function groundDown(grid: TerrainGrid, north: number, east: number): number {
  const dem = sampleTerrainHeight(grid, north, east);
  if (dem !== null) return grid.originElev - dem;
  // Outside the 5 m DEM the west and north strips stand on the backdrop, not at the origin plane.
  const back = artBackdrop ? sampleTerrainHeight(artBackdrop, north, east) : null;
  return grid.originElev - (back ?? grid.originElev);
}

function ribbon(
  line: Array<[number, number]>,
  grid: TerrainGrid,
  halfWidth: number,
  liftM: number,
  mat: THREE.Material,
  name: string,
): THREE.Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let along = 0;
  for (let i = 0; i < line.length; i++) {
    const point = line[i]!;
    const prev = line[Math.max(0, i - 1)]!;
    const next = line[Math.min(line.length - 1, i + 1)]!;
    const dn = next[0] - prev[0];
    const de = next[1] - prev[1];
    const len = Math.hypot(dn, de) || 1;
    const nn = (de / len) * halfWidth;
    const ne = (-dn / len) * halfWidth;
    if (i > 0) along += Math.hypot(point[0] - line[i - 1]![0], point[1] - line[i - 1]![1]);
    const down = groundDown(grid, point[0], point[1]) - liftM;
    positions.push(point[0] + nn, point[1] + ne, down, point[0] - nn, point[1] - ne, down);
    uvs.push(along, 0, along, halfWidth * 2);
    if (i > 0) {
      const b = (i - 1) * 2;
      indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.userData.surface = "terrain";
  return mesh;
}

function openRing(ring: Array<[number, number]>): Array<[number, number]> {
  if (ring.length > 2 && ring[0]![0] === ring[ring.length - 1]![0] && ring[0]![1] === ring[ring.length - 1]![1]) {
    return ring.slice(0, -1);
  }
  return ring;
}

function fillRing(
  ring: Array<[number, number]>,
  grid: TerrainGrid,
  liftM: number,
  mat: THREE.Material,
  name: string,
  maxSpanM = 8,
  maxDepth = 3,
): THREE.Mesh {
  const open = openRing(ring);
  const contour = open.map(([north, east]) => new THREE.Vector2(east, north));
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const emit = (north: number, east: number) => {
    const index = positions.length / 3;
    positions.push(north, east, groundDown(grid, north, east) - liftM);
    uvs.push(east, north);
    return index;
  };
  const subdivide = (a: [number, number], b: [number, number], c: [number, number], depth: number) => {
    const span = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1]), Math.hypot(a[0] - c[0], a[1] - c[1]));
    // Fine enough that the paved surface follows the heightfield and grass cannot poke through.
    if (depth < maxDepth && span > maxSpanM) {
      const ab: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const bc: [number, number] = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
      const ca: [number, number] = [(c[0] + a[0]) / 2, (c[1] + a[1]) / 2];
      subdivide(a, ab, ca, depth + 1);
      subdivide(ab, b, bc, depth + 1);
      subdivide(ca, bc, c, depth + 1);
      subdivide(ab, bc, ca, depth + 1);
      return;
    }
    indices.push(emit(a[0], a[1]), emit(b[0], b[1]), emit(c[0], c[1]));
  };
  for (const face of faces) {
    const a = open[face[0]!]!;
    const b = open[face[1]!]!;
    const c = open[face[2]!]!;
    subdivide(a, b, c, 0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.name = name;
  mesh.receiveShadow = true;
  mesh.userData.surface = "terrain";
  return mesh;
}

function osmRoads(
  ways: SurfaceWay[],
  grid: TerrainGrid,
  hero: MaleconHeroData,
  asphalt: THREE.Texture | null,
  concrete: THREE.Texture | null,
): THREE.Group {
  const group = new THREE.Group();
  group.name = "art-osm-roads";
  const buckets = {
    asphalt: { positions: [] as number[], uvs: [] as number[], indices: [] as number[] },
    concrete: { positions: [] as number[], uvs: [] as number[], indices: [] as number[] },
  };
  for (const way of ways) {
    if (way.line.length < 2) continue;
    const mid = way.line[Math.floor(way.line.length / 2)]!;
    if (pointInRing(mid[0], mid[1], hero.road) || pointInRing(mid[0], mid[1], hero.promenade) || pointInRing(mid[0], mid[1], hero.sidewalk)) {
      continue;
    }
    const half = Math.max(1.6, (way.widthM || 6) / 2);
    const bucket = way.material === "concrete" ? buckets.concrete : buckets.asphalt;
    appendRibbon(bucket, way.line, grid, half, 0.025);
  }
  const add = (bucket: { positions: number[]; uvs: number[]; indices: number[] }, mat: THREE.Material, name: string) => {
    if (bucket.indices.length === 0) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(bucket.positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(bucket.uvs, 2));
    geometry.setIndex(bucket.indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.name = name;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  add(buckets.asphalt, material(asphalt, 0x3e4248, 6), "art-osm-asphalt");
  add(buckets.concrete, material(concrete, 0xcfc8bc, 3), "art-osm-concrete");
  return group;
}

function appendRibbon(
  bucket: { positions: number[]; uvs: number[]; indices: number[] },
  line: Array<[number, number]>,
  grid: TerrainGrid,
  halfWidth: number,
  liftM: number,
): void {
  const base = bucket.positions.length / 3;
  let along = 0;
  for (let i = 0; i < line.length; i++) {
    const point = line[i]!;
    const prev = line[Math.max(0, i - 1)]!;
    const next = line[Math.min(line.length - 1, i + 1)]!;
    const dn = next[0] - prev[0];
    const de = next[1] - prev[1];
    const len = Math.hypot(dn, de) || 1;
    const nn = (de / len) * halfWidth;
    const ne = (-dn / len) * halfWidth;
    if (i > 0) along += Math.hypot(point[0] - line[i - 1]![0], point[1] - line[i - 1]![1]);
    const down = groundDown(grid, point[0], point[1]) - liftM;
    bucket.positions.push(point[0] + nn, point[1] + ne, down, point[0] - nn, point[1] - ne, down);
    bucket.uvs.push(along, 0, along, halfWidth * 2);
    if (i > 0) {
      const b = base + (i - 1) * 2;
      bucket.indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
  }
}

function seawallSkin(line: Array<[number, number]>, grid: TerrainGrid, texture: THREE.Texture | null): THREE.Mesh {
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const dry = new THREE.Color("#B8AE9E");
  const wet = new THREE.Color("#5A564D");
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const topA = groundDown(grid, a[0], a[1]);
    const topB = groundDown(grid, b[0], b[1]);
    const base = positions.length / 3;
    positions.push(a[0], a[1], topA, b[0], b[1], topB, a[0], a[1], grid.originElev + 0.4, b[0], b[1], grid.originElev + 0.4);
    for (const color of [dry, dry, wet, wet]) colors.push(color.r, color.g, color.b);
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({
      map: texture,
      vertexColors: true,
      roughness: 0.8,
      side: THREE.DoubleSide,
    }),
  );
  mesh.name = "art-seawall";
  mesh.userData.surface = "landmark";
  return mesh;
}

function walkLine(line: Array<[number, number]>, stepM: number): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  let carry = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let walked = carry;
    while (walked < len) {
      const t = walked / (len || 1);
      points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      walked += stepM;
    }
    carry = walked - len;
  }
  return points;
}

function balustrade(line: Array<[number, number]>, grid: TerrainGrid): THREE.Group {
  const posts = walkLine(line, 2.0);
  const balusters = walkLine(line, 0.28).filter((point) =>
    posts.every((post) => Math.hypot(post[0] - point[0], post[1] - point[1]) > 0.14),
  );
  const white = new THREE.MeshStandardMaterial({ color: 0xf3efe6, roughness: 0.7 });
  // NED boxes already use Z as down, so the post height stays on Z.
  const postMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.16, SEAWALL_RAIL_TOP_M), white, Math.max(posts.length, 1));
  const balusterMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.09, 0.09, 0.86),
    white,
    Math.max(balusters.length, 1),
  );
  const dummy = new THREE.Object3D();
  posts.forEach((post, index) => {
    dummy.position.set(post[0], post[1], groundDown(grid, post[0], post[1]) - SEAWALL_RAIL_TOP_M / 2);
    dummy.updateMatrix();
    postMesh.setMatrixAt(index, dummy.matrix);
  });
  balusters.forEach((post, index) => {
    dummy.position.set(post[0], post[1], groundDown(grid, post[0], post[1]) - 0.18 - 0.43);
    dummy.updateMatrix();
    balusterMesh.setMatrixAt(index, dummy.matrix);
  });
  postMesh.count = posts.length;
  balusterMesh.count = balusters.length;
  postMesh.name = "art-balustrade-posts";
  balusterMesh.name = "art-balustrade";
  postMesh.castShadow = false;
  const group = new THREE.Group();
  group.name = "art-balustrade";
  group.userData.postSizeM = { width: 0.16, height: SEAWALL_RAIL_TOP_M };
  group.add(rail(line, grid, 0.18, 0.28, 0.18));
  group.add(postMesh, balusterMesh);
  group.add(rail(line, grid, SEAWALL_RAIL_TOP_M - 0.06, 0.14, 0.08));
  return group;
}

function rail(line: Array<[number, number]>, grid: TerrainGrid, liftM: number, widthM: number, heightM: number): THREE.Mesh {
  const dense: Array<[number, number]> = [];
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(span / 0.5));
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      dense.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  if (line.length) dense.push(line[line.length - 1]!);
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < dense.length; i++) {
    const point = dense[i]!;
    line = dense;
    const prev = line[Math.max(0, i - 1)]!;
    const next = line[Math.min(line.length - 1, i + 1)]!;
    const dn = next[0] - prev[0];
    const de = next[1] - prev[1];
    const len = Math.hypot(dn, de) || 1;
    const nn = (de / len) * (widthM / 2);
    const ne = (-dn / len) * (widthM / 2);
    const down = groundDown(grid, point[0], point[1]) - liftM;
    positions.push(point[0] + nn, point[1] + ne, down, point[0] - nn, point[1] - ne, down);
    positions.push(point[0] + nn, point[1] + ne, down - heightM, point[0] - nn, point[1] - ne, down - heightM);
    if (i > 0) {
      const b = (i - 1) * 4;
      indices.push(b, b + 1, b + 4, b + 1, b + 5, b + 4);
      indices.push(b + 2, b + 6, b + 3, b + 3, b + 6, b + 7);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.64, side: THREE.DoubleSide }));
  mesh.name = "art-balustrade-rail";
  return mesh;
}

function kerbs(line: Array<[number, number]>, grid: TerrainGrid): THREE.Mesh {
  return ribbon(openRing(line), grid, 0.22, 0.13, new THREE.MeshStandardMaterial({ color: 0x3f3a34, roughness: 0.9 }), "art-kerb");
}

function facades(
  buildings: Array<{ ring: Array<[number, number]>; heightM: number; facade?: string }>,
  grid: TerrainGrid,
  road: Array<[number, number]>,
): THREE.Group {
  const group = new THREE.Group();
  group.name = "art-facades";
  const near = buildings.filter((building) => {
    const north = building.ring.reduce((sum, point) => sum + point[0], 0) / building.ring.length;
    const east = building.ring.reduce((sum, point) => sum + point[1], 0) / building.ring.length;
    if (road.some((point) => Math.hypot(point[0] - north, point[1] - east) < 140)) return true;
    // The lighthouse camera sits beside way/253191786. Dress that wall so it is not a blank slab.
    return Math.hypot(north + 121.1, east - 128.4) < 80 || Math.hypot(north + 6.5, east - 15.6) < 70;
  });
  const windowGeo = new THREE.BoxGeometry(0.1, 1.05, 1.35);
  const doorGeo = new THREE.BoxGeometry(0.12, 1.2, 2.2);
  const balconyGeo = new THREE.BoxGeometry(1.35, 1.7, 0.22);
  const railGeo = new THREE.BoxGeometry(1.35, 0.08, 0.85);
  const trimGeo = new THREE.BoxGeometry(1, 0.55, 0.42);
  const windows = new THREE.InstancedMesh(windowGeo, new THREE.MeshStandardMaterial({ color: 0x1c2830, roughness: 0.28 }), Math.max(near.length * 24, 1));
  const doors = new THREE.InstancedMesh(doorGeo, new THREE.MeshStandardMaterial({ color: 0x6a4632, roughness: 0.7 }), Math.max(near.length * 3, 1));
  const balconies = new THREE.InstancedMesh(balconyGeo, new THREE.MeshStandardMaterial({ color: 0xf4efe4, roughness: 0.62 }), Math.max(near.length * 16, 1));
  const balconyRails = new THREE.InstancedMesh(railGeo, new THREE.MeshStandardMaterial({ color: 0x5c4636, roughness: 0.55 }), Math.max(near.length * 16, 1));
  const parapets = new THREE.InstancedMesh(trimGeo, new THREE.MeshStandardMaterial({ color: 0xf7f2ea, roughness: 0.8 }), Math.max(near.length * 8, 1));
  const cornices = new THREE.InstancedMesh(trimGeo, new THREE.MeshStandardMaterial({ color: 0xcbbba6, roughness: 0.78 }), Math.max(near.length * 8, 1));
  const dummy = new THREE.Object3D();
  let windowCount = 0;
  let doorCount = 0;
  let balconyCount = 0;
  let trimCount = 0;
  near.forEach((building) => {
    const ring = building.ring[0] && building.ring[0][0] === building.ring[building.ring.length - 1]?.[0] ? building.ring.slice(0, -1) : building.ring;
    const centreN = ring.reduce((sum, point) => sum + point[0], 0) / ring.length;
    const centreE = ring.reduce((sum, point) => sum + point[1], 0) / ring.length;
    // way/253191786 sits beside the lighthouse camera and more than 55 m off the road.
    const landmarkFace = Math.hypot(centreN + 109.8, centreE - 146.2) < 30;
    for (let edge = 0; edge < ring.length; edge++) {
      const a = ring[edge]!;
      const b = ring[(edge + 1) % ring.length]!;
      const north = (a[0] + b[0]) / 2;
      const east = (a[1] + b[1]) / 2;
      const roadDistance = Math.min(...road.map((point) => Math.hypot(point[0] - north, point[1] - east)));
      if (roadDistance > 55 && !landmarkFace) continue;
      const ground = Math.min(...ring.map(([n, e]) => sampleTerrainHeight(grid, n, e) ?? grid.originElev));
      const base = grid.originElev - ground;
      const heading = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const centroidN = ring.reduce((sum, point) => sum + point[0], 0) / ring.length;
      const centroidE = ring.reduce((sum, point) => sum + point[1], 0) / ring.length;
      let outN = -Math.sin(heading);
      let outE = Math.cos(heading);
      if (Math.hypot(north + outN - centroidN, east + outE - centroidE) < Math.hypot(north - outN - centroidN, east - outE - centroidE)) {
        outN = -outN;
        outE = -outE;
      }
      const face = heading + Math.PI / 2;
      if (doorCount < doors.instanceMatrix.count) {
        dummy.position.set(north + outN * 0.08, east + outE * 0.08, base - 1.15);
        dummy.rotation.set(0, 0, face);
        dummy.updateMatrix();
        doors.setMatrixAt(doorCount++, dummy.matrix);
      }
      const floors = Math.max(1, Math.min(4, Math.round(building.heightM / 3.1)));
      const slots = Math.max(1, Math.min(4, Math.floor(length / 2.1)));
      for (let floor = 0; floor < floors; floor++) {
        for (let slot = 0; slot < slots; slot++) {
          if (floor === 0 && slot === Math.floor(slots / 2)) continue;
          const along = (slot - (slots - 1) / 2) * 1.7;
          const n = north + Math.cos(heading) * along + outN * 0.08;
          const e = east + Math.sin(heading) * along + outE * 0.08;
          if (windowCount < windows.instanceMatrix.count) {
            dummy.position.set(n, e, base - 1.75 - floor * 2.9);
            dummy.rotation.set(0, 0, face);
            dummy.updateMatrix();
            windows.setMatrixAt(windowCount++, dummy.matrix);
          }
          if (floor > 0 && balconyCount < balconies.instanceMatrix.count) {
            dummy.position.set(n + outN * 0.78, e + outE * 0.78, base - 0.95 - floor * 2.9);
            dummy.rotation.set(0, 0, heading);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            balconies.setMatrixAt(balconyCount, dummy.matrix);
            dummy.position.set(n + outN * 1.45, e + outE * 1.45, base - 1.45 - floor * 2.9);
            dummy.updateMatrix();
            balconyRails.setMatrixAt(balconyCount, dummy.matrix);
            balconyCount += 1;
          }
        }
      }
      if (trimCount < parapets.instanceMatrix.count) {
        dummy.position.set(north + outN * 0.16, east + outE * 0.16, base - building.heightM - 0.28);
        dummy.rotation.set(0, 0, heading);
        dummy.scale.set(length + 0.3, 1.15, 1.8);
        dummy.updateMatrix();
        parapets.setMatrixAt(trimCount, dummy.matrix);
        dummy.position.set(north + outN * 0.28, east + outE * 0.28, base - building.heightM + 0.08);
        dummy.scale.set(length + 0.45, 1.35, 0.85);
        dummy.updateMatrix();
        cornices.setMatrixAt(trimCount, dummy.matrix);
        trimCount += 1;
        dummy.scale.set(1, 1, 1);
      }
    }
  });
  windows.count = windowCount;
  doors.count = doorCount;
  balconies.count = balconyCount;
  balconyRails.count = balconyCount;
  parapets.count = trimCount;
  cornices.count = trimCount;
  windows.name = "art-windows";
  doors.name = "art-doors";
  balconies.name = "art-balconies";
  balconyRails.name = "art-balcony-rails";
  parapets.name = "art-parapets";
  cornices.name = "art-cornices";
  group.add(windows, doors, balconies, balconyRails, parapets, cornices);
  return group;
}

function palms(hero: MaleconHeroData, grid: TerrainGrid, isWater: (north: number, east: number) => boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = "art-palms";
  const items = hero.props.filter((prop) => {
    if (prop.kind !== "palm") return false;
    if (isWater(prop.north, prop.east)) return false;
    const elevation = grid.originElev - groundDown(grid, prop.north, prop.east);
    return elevation > 0.6;
  });
  group.userData.palms = items.map((prop) => ({ north: prop.north, east: prop.east }));
  const segments = 7;
  const fronds = 18;
  const trunk = new THREE.CylinderGeometry(0.16, 0.28, 1, 8);
  trunk.rotateX(Math.PI / 2);
  const trunks = new THREE.InstancedMesh(trunk, new THREE.MeshStandardMaterial({ color: 0x8a7358, roughness: 0.94 }), items.length * segments);
  const frond = new THREE.BoxGeometry(0.22, 3.1, 0.05);
  frond.translate(0, 1.55, 0);
  const crowns = new THREE.InstancedMesh(
    frond,
    new THREE.MeshStandardMaterial({ color: 0x3d7a38, roughness: 0.78, side: THREE.DoubleSide }),
    items.length * fronds,
  );
  const dummy = new THREE.Object3D();
  items.forEach((prop, index) => {
    const down = groundDown(grid, prop.north, prop.east);
    const scale = 0.72 + ((index * 17) % 9) * 0.05;
    const height = 8.6 * scale;
    const bend = 0.12 + ((index * 5) % 6) * 0.035;
    const lean = ((index * 3) % 7) * 0.04;
    for (let segment = 0; segment < segments; segment++) {
      const t = (segment + 0.5) / segments;
      const ring = segment % 2 === 0 ? 1.08 : 0.92;
      dummy.position.set(prop.north + bend * t * t * 1.6, prop.east + lean * t, down - height * t);
      dummy.rotation.set(lean * t, 0, bend * t);
      dummy.scale.set(scale * ring, scale * ring, height / segments);
      dummy.updateMatrix();
      trunks.setMatrixAt(index * segments + segment, dummy.matrix);
    }
    dummy.scale.set(1, 1, 1);
    for (let k = 0; k < fronds; k++) {
      const tier = k < 10 ? 0 : 1;
      dummy.position.set(prop.north + bend * 1.6, prop.east + lean, down - height + tier * 0.35);
      dummy.rotation.set(1.15 + tier * 0.25, 0, (k / fronds) * Math.PI * 2 + index * 0.2);
      dummy.scale.set(scale, scale * (tier ? 0.8 : 1), scale);
      dummy.updateMatrix();
      crowns.setMatrixAt(index * fronds + k, dummy.matrix);
    }
    dummy.scale.set(1, 1, 1);
  });
  trunks.castShadow = true;
  crowns.castShadow = true;
  group.add(trunks, crowns);
  return group;
}

function lamps(hero: MaleconHeroData, grid: TerrainGrid): THREE.Group {
  const group = new THREE.Group();
  const items = hero.props.filter((prop) => prop.kind === "lamp");
  const pole = new THREE.CylinderGeometry(0.05, 0.08, 6.5, 6);
  pole.rotateX(Math.PI / 2);
  const poles = new THREE.InstancedMesh(pole, new THREE.MeshStandardMaterial({ color: 0x2e3338, metalness: 0.75, roughness: 0.45 }), items.length);
  const head = new THREE.SphereGeometry(0.22, 6, 5);
  const heads = new THREE.InstancedMesh(head, new THREE.MeshStandardMaterial({ color: 0xf2e2b8, roughness: 0.4 }), items.length);
  const dummy = new THREE.Object3D();
  items.forEach((prop, index) => {
    const down = groundDown(grid, prop.north, prop.east);
    dummy.position.set(prop.north, prop.east, down - 3.25);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    poles.setMatrixAt(index, dummy.matrix);
    dummy.position.set(prop.north + 0.7, prop.east, down - 6.3);
    dummy.updateMatrix();
    heads.setMatrixAt(index, dummy.matrix);
  });
  group.add(poles, heads);
  group.name = "art-lamps";
  return group;
}

function benches(hero: MaleconHeroData, grid: TerrainGrid): THREE.InstancedMesh {
  const items = hero.props.filter((prop) => prop.kind === "bench");
  const geometry = new THREE.BoxGeometry(1.8, 0.55, 0.45);
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ color: 0xcfc6b6, roughness: 0.75 }), items.length);
  const dummy = new THREE.Object3D();
  items.forEach((prop, index) => {
    dummy.position.set(prop.north, prop.east, groundDown(grid, prop.north, prop.east) - 0.28);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  });
  mesh.name = "art-benches";
  return mesh;
}

function fortArt(
  hero: MaleconHeroData,
  grid: TerrainGrid,
  texture: THREE.Texture | null,
  isWater: (north: number, east: number) => boolean,
): THREE.Group {
  const group = new THREE.Group();
  group.name = "art-fortaleza";
  const fort = hero.landmarks.find((item) => item.kind === "fort");
  if (!fort?.ring) return group;
  const mat = material(texture, 0xc4b396, 4);
  mat.side = THREE.DoubleSide;
  const plinthMat = material(texture, 0x6d6458, 4);
  plinthMat.color.set("#8d8478");
  plinthMat.side = THREE.DoubleSide;
  const ring = fort.ring;
  const open = ring[0] && ring[ring.length - 1] && ring[0][0] === ring[ring.length - 1]![0] ? ring.slice(0, -1) : ring;
  const platform = fortPlatformHeights(ring, grid);
  const base = grid.originElev - platform.min;
  const deck = grid.originElev - platform.max;
  const wallH = Math.max(8, Math.min(10, fort.heightM || 9));
  const centreN = open.reduce((sum, point) => sum + point[0], 0) / open.length;
  const centreE = open.reduce((sum, point) => sum + point[1], 0) / open.length;
  // Plinth fills the slope up to a level deck. Walls then rise a full 8–10 m on every face.
  const plinth = new THREE.Mesh(thickWall(open, centreN, centreE, 1.7, base, deck), plinthMat);
  // The plinth is the fort base: it runs from the lowest footprint sample up to the level deck.
  plinth.name = "art-fortaleza";
  group.add(plinth);
  const wall = new THREE.Mesh(thickWall(open, centreN, centreE, 1.7, deck, deck - wallH), mat);
  wall.castShadow = true;
  wall.name = "fort-wall";
  group.add(wall);
  const roof = new THREE.Mesh(extrude(ring, deck - wallH + 0.04, deck - wallH), mat);
  roof.name = "fort-roof";
  group.add(roof);
  const parapet = new THREE.Mesh(thickWall(open, centreN, centreE, 0.55, deck - wallH, deck - wallH - 0.45), mat);
  parapet.name = "fort-parapet";
  group.add(parapet);
  const merlonGeo = new THREE.BoxGeometry(1.05, 1.15, 1.25);
  const merlons: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();
  let gate: { north: number; east: number; yaw: number } | null = null;
  let gateNorth = Infinity;
  for (let i = 0; i < open.length; i++) {
    const a = open[i]!;
    const b = open[(i + 1) % open.length]!;
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const midN = (a[0] + b[0]) / 2;
    const midE = (a[1] + b[1]) / 2;
    if (span > 8 && midN < gateNorth) {
      gateNorth = midN;
      gate = { north: midN, east: midE, yaw: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    }
    const steps = Math.max(1, Math.round(span / 1.7));
    for (let step = 0; step < steps; step++) {
      if (step % 2 === 1) continue;
      const t = (step + 0.5) / steps;
      const north = a[0] + (b[0] - a[0]) * t;
      const east = a[1] + (b[1] - a[1]) * t;
      if (gate && Math.hypot(north - gate.north, east - gate.east) < 2.4) continue;
      dummy.position.set(north, east, deck - wallH - 1.15);
      dummy.rotation.set(0, 0, Math.atan2(b[1] - a[1], b[0] - a[0]));
      dummy.updateMatrix();
      merlons.push(dummy.matrix.clone());
    }
  }
  const merlonMesh = new THREE.InstancedMesh(merlonGeo, mat, Math.max(merlons.length, 1));
  merlons.forEach((matrix, index) => merlonMesh.setMatrixAt(index, matrix));
  merlonMesh.count = merlons.length;
  merlonMesh.name = "fort-merlons";
  group.add(merlonMesh);
  if (gate) {
    const outwardN = gate.north - centreN;
    const outwardE = gate.east - centreE;
    const outward = Math.hypot(outwardN, outwardE) || 1;
    const nOut = outwardN / outward;
    const eOut = outwardE / outward;
    // Door faces out of the south wall. Box axes are north, east, down.
    const gateMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 4.2, 5.0),
      new THREE.MeshStandardMaterial({ color: 0x2a241c, roughness: 0.7 }),
    );
    gateMesh.position.set(gate.north + nOut * 1.95, gate.east + eOut * 1.95, deck - 2.5);
    // Thin box axis is north; add a quarter turn so the door faces out of the wall.
    gateMesh.rotation.z = gate.yaw + Math.PI / 2;
    gateMesh.name = "fort-gate";
    group.add(gateMesh);
    const surround = new THREE.Mesh(new THREE.BoxGeometry(0.28, 5.4, 5.9), mat);
    surround.position.set(gate.north + nOut * 1.78, gate.east + eOut * 1.78, deck - 2.95);
    surround.rotation.z = gate.yaw + Math.PI / 2;
    surround.name = "fort-gate-surround";
    group.add(surround);
  }
  // The fort-close camera sits below the parapet. A 9 m keep stays hidden behind the south wall;
  // 16 m clears that sightline so the keep reads above the walls.
  const keepH = 16;
  const keep = new THREE.Mesh(new THREE.BoxGeometry(14, 11, keepH), mat);
  keep.position.set(centreN, centreE, deck - wallH - keepH / 2);
  keep.name = "fort-keep";
  group.add(keep);
  const keepRoof = new THREE.Mesh(new THREE.BoxGeometry(15.2, 12.2, 0.45), mat);
  keepRoof.position.set(centreN, centreE, deck - wallH - keepH - 0.2);
  keepRoof.name = "fort-keep-roof";
  group.add(keepRoof);
  const corners = open
    .map((point, index) => {
      const prev = open[(index + open.length - 1) % open.length]!;
      const next = open[(index + 1) % open.length]!;
      const ax = point[0] - prev[0];
      const ay = point[1] - prev[1];
      const bx = next[0] - point[0];
      const by = next[1] - point[1];
      const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
      return { point, turn };
    })
    .sort((a, b) => b.turn - a.turn)
    .slice(0, 4);
  for (const corner of corners) {
    let north = corner.point[0];
    let east = corner.point[1];
    // Sit the bastion on the OSM corner so the drum reads from outside. Collision stays on the roof ring.
    let radius = 5.1;
    const inwardN = centreN - north;
    const inwardE = centreE - east;
    const inward = Math.hypot(inwardN, inwardE) || 1;
    // The seaward corner sits on the water index. Pull the drum inland until its rim is dry.
    for (let attempt = 0; attempt < 12; attempt++) {
      let wet = false;
      const rim = radius + 0.7;
      for (let a = 0; a < 24; a++) {
        const ang = (a / 24) * Math.PI * 2;
        if (isWater(north + Math.cos(ang) * rim, east + Math.sin(ang) * rim)) wet = true;
      }
      if (!wet) break;
      radius = Math.max(3.4, radius - 0.2);
      north += (inwardN / inward) * 0.3;
      east += (inwardE / inward) * 0.3;
    }
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius + 0.45, wallH + 2.2, 18), mat);
    turret.rotation.x = Math.PI / 2;
    turret.position.set(north, east, deck - (wallH + 2.2) / 2);
    turret.name = "fort-bastion";
    group.add(turret);
  }
  return group;
}

/** Give OSM building walls a plaster map. Vertex colours still carry the facade palette. */
export function dressBuildingWalls(root: THREE.Object3D, texture: THREE.Texture | null, originElev: number): void {
  if (!texture) return;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.name.startsWith("buildings-")) return;
    const position = mesh.geometry.getAttribute("position");
    if (!position) return;
    const uvs = new Float32Array(position.count * 2);
    for (let i = 0; i < position.count; i++) {
      const north = position.getX(i);
      const east = position.getY(i);
      const elev = originElev - position.getZ(i);
      uvs[i * 2] = (north + east) / 2.4;
      uvs[i * 2 + 1] = elev / 2.4;
    }
    mesh.geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    const material = mesh.material;
    if (!(material instanceof THREE.MeshStandardMaterial)) return;
    const map = texture.clone();
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = texture.anisotropy;
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.needsUpdate = true;
    material.map = map;
    material.color.set(0xffffff);
    material.needsUpdate = true;
  });
}

function thickWall(
  open: Array<[number, number]>,
  centreN: number,
  centreE: number,
  thicknessM: number,
  baseDown: number,
  topDown: number,
): THREE.BufferGeometry {
  const inner = open.map(([north, east]) => {
    const dn = centreN - north;
    const de = centreE - east;
    const span = Math.hypot(dn, de) || 1;
    return [north + (dn / span) * thicknessM, east + (de / span) * thicknessM] as [number, number];
  });
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const push = (north: number, east: number, down: number, u: number, v: number) => {
    positions.push(north, east, down);
    uvs.push(u, v);
    return positions.length / 3 - 1;
  };
  let along = 0;
  const wallV = Math.abs(baseDown - topDown);
  for (let i = 0; i < open.length; i++) {
    const j = (i + 1) % open.length;
    const o0 = open[i]!;
    const o1 = open[j]!;
    const i0 = inner[i]!;
    const i1 = inner[j]!;
    const span = Math.hypot(o1[0] - o0[0], o1[1] - o0[1]);
    const u0 = along;
    const u1 = along + span;
    along += span;
    const a = push(o0[0], o0[1], baseDown, u0, 0);
    const b = push(o1[0], o1[1], baseDown, u1, 0);
    const c = push(o1[0], o1[1], topDown, u1, wallV);
    const d = push(o0[0], o0[1], topDown, u0, wallV);
    indices.push(a, b, d, b, c, d);
    const e = push(i1[0], i1[1], baseDown, u1, 0);
    const f = push(i0[0], i0[1], baseDown, u0, 0);
    const g = push(i0[0], i0[1], topDown, u0, wallV);
    const h = push(i1[0], i1[1], topDown, u1, wallV);
    indices.push(e, f, h, f, g, h);
    const t0 = push(o0[0], o0[1], topDown, u0, 0);
    const t1 = push(o1[0], o1[1], topDown, u1, 0);
    const t2 = push(i1[0], i1[1], topDown, u1, 0.4);
    const t3 = push(i0[0], i0[1], topDown, u0, 0.4);
    indices.push(t0, t1, t3, t1, t2, t3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function extrude(ring: Array<[number, number]>, baseDown: number, roofDown: number): THREE.BufferGeometry {
  const open = ring[0] && ring[ring.length - 1] && ring[0][0] === ring[ring.length - 1]![0] ? ring.slice(0, -1) : ring;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (const [north, east] of open) {
    positions.push(north, east, baseDown);
    uvs.push(east, north);
  }
  for (const [north, east] of open) {
    positions.push(north, east, roofDown);
    uvs.push(east, north);
  }
  const n = open.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    indices.push(i, j, n + i, j, n + j, n + i);
  }
  for (let i = 1; i < n - 1; i++) indices.push(n, n + i, n + i + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function lighthouseArt(hero: MaleconHeroData, grid: TerrainGrid, texture: THREE.Texture | null): THREE.Group {
  const group = new THREE.Group();
  group.name = "art-lighthouse";
  const light = hero.landmarks.find((item) => item.kind === "lighthouse");
  if (light?.north === undefined || light.east === undefined) return group;
  const down = groundDown(grid, light.north, light.east);
  const iron = material(texture, 0xe0b03b, 2);
  iron.color.set("#E2B43A");
  iron.metalness = 0.35;
  iron.roughness = 0.42;
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 2.45, 20.4, 16), iron);
  tower.rotation.x = Math.PI / 2;
  tower.position.set(light.north, light.east, down - 10.2);
  const bandMat = new THREE.MeshStandardMaterial({ color: 0x3a3328, metalness: 0.45, roughness: 0.4 });
  for (const [radius, height] of [[2.15, 4.2], [1.7, 9.4], [1.28, 14.6]] as const) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius + 0.04, 0.28, 16), bandMat);
    band.rotation.x = Math.PI / 2;
    band.position.set(light.north, light.east, down - height);
    group.add(band);
  }
  const gallery = new THREE.Mesh(
    new THREE.CylinderGeometry(1.9, 1.9, 0.22, 16),
    new THREE.MeshStandardMaterial({ color: 0x2a2d32, metalness: 0.65, roughness: 0.38 }),
  );
  gallery.rotation.x = Math.PI / 2;
  gallery.position.set(light.north, light.east, down - 20.6);
  const lantern = new THREE.Mesh(
    new THREE.CylinderGeometry(1.2, 1.2, 2.2, 12),
    new THREE.MeshStandardMaterial({ color: 0xf4efe2, roughness: 0.22, metalness: 0.15 }),
  );
  lantern.rotation.x = Math.PI / 2;
  lantern.position.set(light.north, light.east, down - 21.8);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(1.4, 1.6, 12), new THREE.MeshStandardMaterial({ color: 0x3a332c, roughness: 0.5 }));
  cap.rotation.x = Math.PI / 2;
  cap.position.set(light.north, light.east, down - 23.6);
  group.add(tower, gallery, lantern, cap);
  return group;
}

function amphitheatreArt(
  hero: MaleconHeroData,
  grid: TerrainGrid,
  texture: THREE.Texture | null,
  isWater: (north: number, east: number) => boolean,
): THREE.Group {
  const group = new THREE.Group();
  group.name = "art-amphitheatre";
  const site = hero.landmarks.find((item) => item.id === "amphitheatre");
  if (site?.north === undefined || site.east === undefined) return group;
  const white = material(texture, 0xefece4, 3);
  white.color.set("#F4F1EA");
  const stageDown = groundDown(grid, site.north, site.east);
  const stageElevation = sampleTerrainHeight(grid, site.north, site.east) ?? 0;
  if (stageElevation <= 1 || isWater(site.north, site.east)) return group;
  const stage = new THREE.Mesh(new THREE.CylinderGeometry(8.2, 8.2, 0.4, 24), new THREE.MeshStandardMaterial({ color: 0xe7e0d2 }));
  stage.rotation.x = Math.PI / 2;
  stage.position.set(site.north, site.east, stageDown - 0.2);
  group.add(stage);
  const pierMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.7, 5.2), white, 11);
  const archMesh = new THREE.InstancedMesh(new THREE.TorusGeometry(1.35, 0.2, 6, 14, Math.PI), white, 10);
  const dummy = new THREE.Object3D();
  let pierCount = 0;
  let archCount = 0;
  const radius = 13.5;
  const count = 11;
  const piers: Array<[number, number, number]> = [];
  for (let i = 0; i < count; i++) {
    const angle = Math.PI * (i / (count - 1));
    let north = site.north + Math.cos(angle) * radius;
    let east = site.east + Math.sin(angle) * radius;
    // Pull any wet pier back toward the stage until it stands on dry land.
    for (let step = 0; step < 8 && (isWater(north, east) || (sampleTerrainHeight(grid, north, east) ?? 0) <= 1); step++) {
      north = site.north + (north - site.north) * 0.82;
      east = site.east + (east - site.east) * 0.82;
    }
    if (isWater(north, east) || (sampleTerrainHeight(grid, north, east) ?? 0) <= 1) continue;
    const down = groundDown(grid, north, east);
    dummy.position.set(north, east, down - 2.6);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    pierMesh.setMatrixAt(pierCount++, dummy.matrix);
    piers.push([north, east, down]);
  }
  for (let i = 0; i < piers.length - 1; i++) {
    const a = piers[i]!;
    const b = piers[i + 1]!;
    const north = (a[0] + b[0]) / 2;
    const east = (a[1] + b[1]) / 2;
    if (isWater(north, east)) continue;
    const down = Math.max(a[2], b[2]);
    dummy.position.set(north, east, down - 4.15);
    dummy.rotation.set(Math.PI / 2, 0, Math.atan2(b[1] - a[1], b[0] - a[0]));
    dummy.updateMatrix();
    archMesh.setMatrixAt(archCount++, dummy.matrix);
  }
  pierMesh.count = pierCount;
  archMesh.count = archCount;
  pierMesh.name = "art-amphitheatre-piers";
  archMesh.name = "art-amphitheatre-arches";
  group.add(pierMesh, archMesh);
  return group;
}

function luperonArt(grid: TerrainGrid): THREE.Group {
  const group = new THREE.Group();
  group.name = "art-luperon";
  const north = 33;
  const east = 70;
  const down = groundDown(grid, north, east);
  const stone = new THREE.MeshStandardMaterial({ color: 0xddd5c5, roughness: 0.7 });
  for (let step = 0; step < 3; step++) {
    const slab = new THREE.Mesh(new THREE.CylinderGeometry(7 - step * 1.2, 7 - step * 1.2, 0.28, 16), stone);
    slab.rotation.x = Math.PI / 2;
    slab.position.set(north, east, down - 0.14 - step * 0.28);
    group.add(slab);
  }
  const pedestal = new THREE.Mesh(new THREE.BoxGeometry(1.8, 3.2, 3.8), stone);
  pedestal.position.set(north, east, down - 0.9 - 1.9);
  const bronze = new THREE.MeshStandardMaterial({ color: 0x3a352d, metalness: 0.8, roughness: 0.42 });
  const horse = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.7, 1.3), bronze);
  horse.position.set(north, east, down - 5.2);
  const rider = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.4, 1.5), bronze);
  rider.position.set(north, east, down - 6.4);
  group.add(pedestal, horse, rider);
  return group;
}

function boats(grid: TerrainGrid): THREE.Group {
  const group = new THREE.Group();
  group.name = "art-yolas";
  const colors = [0x1f5a8a, 0xb83b2e, 0xe8e6df, 0x1f5a8a, 0xb83b2e, 0xe8e6df];
  colors.forEach((color, index) => {
    const hull = new THREE.Mesh(new THREE.BoxGeometry(5.4, 1.6, 0.55), new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
    const north = -640 - index * 18;
    const east = 980 + (index % 2) * 12;
    hull.position.set(north, east, grid.originElev - 0.15);
    hull.rotation.z = 0.4;
    group.add(hull);
  });
  return group;
}

function backdropArt(hero: MaleconHeroData, backdrop: TerrainGrid): THREE.Group {
  const group = new THREE.Group();
  group.name = "art-backdrop";
  const christ = geoToNed(ORIGIN, { lat: hero.backdrop.christ.lat, lon: hero.backdrop.christ.lon });
  const peak = sampleTerrainHeight(backdrop, christ.x, christ.y) ?? hero.backdrop.peak.elevationM;
  const down = backdrop.originElev - peak;
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f0eb, roughness: 0.6 });
  const dome = new THREE.Mesh(new THREE.CylinderGeometry(4, 4.5, 8, 12), white);
  dome.rotation.x = Math.PI / 2;
  dome.position.set(christ.x, christ.y, down - 4);
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 10), white);
  body.position.set(christ.x, christ.y, down - 13);
  const arms = new THREE.Mesh(new THREE.BoxGeometry(8, 0.6, 0.7), white);
  arms.position.set(christ.x, christ.y, down - 16);
  group.add(dome, body, arms);
  hero.backdrop.teleferico.forEach(([north, east], index) => {
    if (index === 0) return;
    const height = sampleTerrainHeight(backdrop, north, east) ?? 200;
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 18), new THREE.MeshStandardMaterial({ color: 0xd8d4cc }));
    pylon.position.set(north, east, backdrop.originElev - height - 9);
    group.add(pylon);
  });
  return group;
}
