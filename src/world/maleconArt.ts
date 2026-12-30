import * as THREE from "three";
import { assetUrl } from "../assetUrl";
import { geoToNed } from "../coords/geo";
import { SEAWALL_RAIL_TOP_M, type MaleconHeroData } from "./maleconHero";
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
): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = "malecon-art";
  const textures = await loadTextures();
  hidePlaceholders(group);
  group.userData.grass = textures.grass ?? null;
  group.userData.artTextures = Object.values(textures).filter((texture): texture is THREE.Texture => texture !== null);

  group.add(ribbon(hero.road, grid, 7, 0.02, material(textures.asphalt ?? null, 0x4a4d52, 6), "art-road"));
  group.add(ribbon(hero.promenade, grid, 5, 0.08, material(textures.concrete ?? null, 0xd8d0c4, 1.2), "art-promenade"));
  group.add(kerbs(hero.road, grid));
  group.add(seawallSkin(hero.seawall, grid, textures.fort ?? null));
  group.add(balustrade(hero.seawall, grid));
  group.add(palms(hero, grid, isWater));
  group.add(facades(buildings, grid, hero.road));
  group.add(lamps(hero, grid));
  group.add(benches(hero, grid));
  group.add(fortArt(hero, grid, textures.fort ?? null));
  group.add(lighthouseArt(hero, grid, textures.plaster ?? null));
  group.add(amphitheatreArt(hero, grid, textures.plaster ?? null));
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

async function loadTextures(): Promise<Record<string, THREE.Texture | null>> {
  if (typeof document === "undefined") {
    return { asphalt: null, concrete: null, sand: null, fort: null, plaster: null, grass: null };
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
          texture.anisotropy = 4;
          resolve(texture);
        },
        undefined,
        () => resolve(null),
      );
    });
  const [asphalt, concrete, sand, fort, plaster, grass] = await Promise.all([
    load("asphalt_03"),
    load("brushed_concrete_03"),
    load("coast_sand_01"),
    load("coral_fort_wall_01"),
    load("plaster_001"),
    load("aerial_grass_rock"),
  ]);
  void sand;
  return { asphalt, concrete, sand, fort, plaster, grass };
}

function material(texture: THREE.Texture | null, color: number, tileM: number): THREE.MeshStandardMaterial {
  const map = texture?.clone() ?? null;
  if (map) {
    map.repeat.set(1 / tileM, 1 / tileM);
    map.needsUpdate = true;
  }
  return new THREE.MeshStandardMaterial({ color: map ? 0xffffff : color, map, roughness: 0.86, metalness: 0.02 });
}

function groundDown(grid: TerrainGrid, north: number, east: number): number {
  return grid.originElev - (sampleTerrainHeight(grid, north, east) ?? grid.originElev);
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

function balustrade(line: Array<[number, number]>, grid: TerrainGrid): THREE.Group {
  const posts: Array<[number, number]> = [];
  let carry = 0;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let walked = carry;
    while (walked < len) {
      const t = walked / (len || 1);
      posts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      walked += 2.5;
    }
    carry = walked - len;
  }
  // NED boxes already use Z as down, so the post height stays on Z.
  const geometry = new THREE.BoxGeometry(0.22, 0.22, SEAWALL_RAIL_TOP_M);
  const mesh = new THREE.InstancedMesh(
    geometry,
    new THREE.MeshStandardMaterial({ color: 0xe2ddd2, roughness: 0.7 }),
    Math.max(posts.length, 1),
  );
  const dummy = new THREE.Object3D();
  posts.forEach((post, index) => {
    dummy.position.set(post[0], post[1], groundDown(grid, post[0], post[1]) - SEAWALL_RAIL_TOP_M / 2);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  });
  mesh.count = posts.length;
  mesh.name = "art-balustrade";
  mesh.castShadow = true;
  const group = new THREE.Group();
  group.name = "art-balustrade";
  group.add(mesh);
  group.add(rail(line, grid, SEAWALL_RAIL_TOP_M - 0.12));
  group.add(rail(line, grid, 0.28));
  return group;
}

function rail(line: Array<[number, number]>, grid: TerrainGrid, liftM: number): THREE.Mesh {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < line.length; i++) {
    const point = line[i]!;
    const down = groundDown(grid, point[0], point[1]) - liftM;
    positions.push(point[0], point[1], down, point[0], point[1], down - 0.12);
    if (i > 0) {
      const b = (i - 1) * 2;
      indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xe2ddd2, roughness: 0.65, side: THREE.DoubleSide }));
  mesh.name = "art-balustrade-rail";
  return mesh;
}

function kerbs(line: Array<[number, number]>, grid: TerrainGrid): THREE.Mesh {
  return ribbon(line, grid, 7.35, 0.16, new THREE.MeshStandardMaterial({ color: 0xe8e0d2, roughness: 0.78 }), "art-kerb");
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
    return road.some((point) => Math.hypot(point[0] - north, point[1] - east) < 70);
  });
  const palette = ["#E7C7B4", "#E4D3A2", "#C9D7C2", "#C5D5E4", "#E6DCC8", "#D7B7A4"];
  const windowGeo = new THREE.BoxGeometry(0.12, 0.95, 1.25);
  const doorGeo = new THREE.BoxGeometry(0.14, 1.15, 2.15);
  const balconyGeo = new THREE.BoxGeometry(1.1, 0.7, 0.12);
  const windows = new THREE.InstancedMesh(windowGeo, new THREE.MeshStandardMaterial({ color: 0x243038, roughness: 0.32 }), Math.max(near.length * 12, 1));
  const doors = new THREE.InstancedMesh(doorGeo, new THREE.MeshStandardMaterial({ color: 0x6a4632, roughness: 0.7 }), Math.max(near.length * 2, 1));
  const balconies = new THREE.InstancedMesh(balconyGeo, new THREE.MeshStandardMaterial({ color: 0xf0ebe3, roughness: 0.7 }), Math.max(near.length * 8, 1));
  const dummy = new THREE.Object3D();
  let windowCount = 0;
  let doorCount = 0;
  let balconyCount = 0;
  near.forEach((building, buildingIndex) => {
    const ring = building.ring[0] && building.ring[0][0] === building.ring[building.ring.length - 1]?.[0] ? building.ring.slice(0, -1) : building.ring;
    const tint = building.facade ?? palette[buildingIndex % palette.length]!;
    for (let edge = 0; edge < ring.length; edge++) {
      const a = ring[edge]!;
      const b = ring[(edge + 1) % ring.length]!;
      const north = (a[0] + b[0]) / 2;
      const east = (a[1] + b[1]) / 2;
      const roadDistance = Math.min(...road.map((point) => Math.hypot(point[0] - north, point[1] - east)));
      if (roadDistance > 42) continue;
      const ground = sampleTerrainHeight(grid, north, east) ?? grid.originElev;
      const base = grid.originElev - ground;
      const heading = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (doorCount < doors.instanceMatrix.count) {
        dummy.position.set(north, east, base - 1.15);
        dummy.rotation.set(0, 0, heading);
        dummy.updateMatrix();
        doors.setMatrixAt(doorCount++, dummy.matrix);
      }
      const floors = Math.max(1, Math.min(3, Math.round(building.heightM / 3.2)));
      const slots = Math.max(1, Math.min(3, Math.floor(length / 2.4)));
      for (let floor = 0; floor < floors; floor++) {
        for (let slot = 0; slot < slots; slot++) {
          if (floor === 0 && slot === Math.floor(slots / 2)) continue;
          const along = (slot - (slots - 1) / 2) * 1.8;
          const n = north + Math.cos(heading) * along;
          const e = east + Math.sin(heading) * along;
          if (windowCount < windows.instanceMatrix.count) {
            dummy.position.set(n, e, base - 1.7 - floor * 3);
            dummy.rotation.set(0, 0, heading);
            dummy.updateMatrix();
            windows.setMatrixAt(windowCount++, dummy.matrix);
          }
          if (floor > 0 && balconyCount < balconies.instanceMatrix.count) {
            dummy.position.set(n, e, base - 0.7 - floor * 3);
            dummy.rotation.set(0, 0, heading);
            dummy.updateMatrix();
            balconies.setMatrixAt(balconyCount++, dummy.matrix);
          }
        }
      }
      const trim = new THREE.MeshStandardMaterial({ color: tint, roughness: 0.82 });
      const parapet = new THREE.Mesh(new THREE.BoxGeometry(length, 0.22, 0.5), trim);
      parapet.position.set(north, east, base - building.heightM - 0.15);
      parapet.rotation.z = heading;
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(length, 0.28, 0.18), trim);
      cornice.position.set(north, east, base - building.heightM + 0.2);
      cornice.rotation.z = heading;
      group.add(parapet, cornice);
    }
  });
  windows.count = windowCount;
  doors.count = doorCount;
  balconies.count = balconyCount;
  windows.name = "art-windows";
  doors.name = "art-doors";
  balconies.name = "art-balconies";
  group.add(windows, doors, balconies);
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

function fortArt(hero: MaleconHeroData, grid: TerrainGrid, texture: THREE.Texture | null): THREE.Group {
  const group = new THREE.Group();
  group.name = "art-fortaleza";
  const fort = hero.landmarks.find((item) => item.kind === "fort");
  if (!fort?.ring) return group;
  const mat = material(texture, 0xc4b396, 4);
  const ring = fort.ring;
  let ground = Infinity;
  for (const [north, east] of ring) ground = Math.min(ground, sampleTerrainHeight(grid, north, east) ?? grid.originElev);
  const base = grid.originElev - ground;
  const wall = new THREE.Mesh(extrude(ring, base, base - 5.2), mat);
  wall.castShadow = true;
  group.add(wall);
  const keep = new THREE.Mesh(new THREE.BoxGeometry(18, 14, 4.2), mat);
  keep.position.set(-6.5, 15.6, base - 7.3);
  group.add(keep);
  for (const [north, east] of [
    [ring[1]![0], ring[1]![1]],
    [ring[13]![0], ring[13]![1]],
    [ring[15]![0], ring[15]![1]],
  ]) {
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.8, 6.2, 10), mat);
    turret.rotation.x = Math.PI / 2;
    turret.position.set(north ?? 0, east ?? 0, base - 3.1);
    group.add(turret);
  }
  return group;
}

function extrude(ring: Array<[number, number]>, baseDown: number, roofDown: number): THREE.BufferGeometry {
  const open = ring[0] && ring[ring.length - 1] && ring[0][0] === ring[ring.length - 1]![0] ? ring.slice(0, -1) : ring;
  const positions: number[] = [];
  const indices: number[] = [];
  for (const [north, east] of open) positions.push(north, east, baseDown);
  for (const [north, east] of open) positions.push(north, east, roofDown);
  const n = open.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    indices.push(i, j, n + i, j, n + j, n + i);
  }
  for (let i = 1; i < n - 1; i++) indices.push(n, n + i, n + i + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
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
  const plaster = material(texture, 0xe0b03b, 2);
  plaster.color.set("#E0B03B");
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.2, 4.2, 2.8), plaster);
  plinth.position.set(light.north, light.east, down - 1.4);
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.6, 15.2, 12), plaster);
  tower.rotation.x = Math.PI / 2;
  tower.position.set(light.north, light.east, down - 2.8 - 7.6);
  const gallery = new THREE.Mesh(
    new THREE.CylinderGeometry(1.7, 1.7, 0.18, 12),
    new THREE.MeshStandardMaterial({ color: 0x26292e, metalness: 0.6, roughness: 0.4 }),
  );
  gallery.rotation.x = Math.PI / 2;
  gallery.position.set(light.north, light.east, down - 14.5);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(1.15, 1.6, 12), new THREE.MeshStandardMaterial({ color: 0x8c2d23, roughness: 0.55 }));
  cap.rotation.x = Math.PI / 2;
  cap.position.set(light.north, light.east, down - 17.2);
  group.add(plinth, tower, gallery, cap);
  return group;
}

function amphitheatreArt(hero: MaleconHeroData, grid: TerrainGrid, texture: THREE.Texture | null): THREE.Group {
  const group = new THREE.Group();
  group.name = "art-amphitheatre";
  const site = hero.landmarks.find((item) => item.id === "amphitheatre");
  if (site?.north === undefined || site.east === undefined) return group;
  const down = groundDown(grid, site.north, site.east);
  const white = material(texture, 0xefece4, 3);
  white.color.set("#EFECE4");
  const stage = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 0.3, 24), new THREE.MeshStandardMaterial({ color: 0xd4cbb8 }));
  stage.rotation.x = Math.PI / 2;
  stage.position.set(site.north, site.east, down - 0.15);
  group.add(stage);
  for (let tier = 0; tier < 8; tier++) {
    const radius = 12 + tier * 2.4;
    const seat = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.35, 4, 28, Math.PI), new THREE.MeshStandardMaterial({ color: 0xd4cbb8 }));
    seat.rotation.x = 0;
    seat.position.set(site.north, site.east, down - 0.4 - tier * 0.45);
    group.add(seat);
  }
  for (let i = 0; i < 16; i++) {
    const angle = Math.PI * (i / 15);
    const north = site.north + Math.cos(angle) * 32;
    const east = site.east + Math.sin(angle) * 32;
    const pier = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 5), white);
    pier.position.set(north, east, down - 2.5);
    group.add(pier);
    if (i < 15) {
      const arch = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.18, 5, 10, Math.PI), white);
      const next = Math.PI * ((i + 1) / 15);
      arch.position.set(site.north + Math.cos((angle + next) / 2) * 32, site.east + Math.sin((angle + next) / 2) * 32, down - 4.2);
      arch.rotation.z = -((angle + next) / 2);
      group.add(arch);
    }
  }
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
