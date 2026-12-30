import * as THREE from "three";
import { geoToNed } from "../coords/geo";
import type { MaleconHeroData } from "./maleconHero";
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
): Promise<THREE.Group> {
  const group = new THREE.Group();
  group.name = "malecon-art";
  const textures = await loadTextures();
  hidePlaceholders(group);

  group.add(ribbon(hero.road, grid, 7, 0.02, material(textures.asphalt ?? null, 0x4a4d52, 6), "art-road"));
  group.add(ribbon(hero.promenade, grid, 5, 0.08, material(textures.concrete ?? null, 0xc8c0b4, 4), "art-promenade"));
  group.add(seawallSkin(hero.seawall, grid, textures.fort ?? null));
  group.add(balustrade(hero.seawall, grid));
  group.add(palms(hero, grid));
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
    return { asphalt: null, concrete: null, sand: null, fort: null, plaster: null };
  }
  const loader = new THREE.TextureLoader();
  const load = (name: string) =>
    new Promise<THREE.Texture | null>((resolve) => {
      loader.load(
        `${TEXTURE_ROOT}/${name}.webp`,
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
  const [asphalt, concrete, sand, fort, plaster] = await Promise.all([
    load("asphalt_03"),
    load("brushed_concrete_03"),
    load("coast_sand_01"),
    load("coral_fort_wall_01"),
    load("plaster_001"),
  ]);
  void sand;
  return { asphalt, concrete, sand, fort, plaster };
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

function balustrade(line: Array<[number, number]>, grid: TerrainGrid): THREE.InstancedMesh {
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
  const geometry = new THREE.BoxGeometry(0.18, 0.18, 1.05);
  geometry.rotateX(Math.PI / 2);
  const mesh = new THREE.InstancedMesh(
    geometry,
    new THREE.MeshStandardMaterial({ color: 0xe2ddd2, roughness: 0.7 }),
    Math.max(posts.length, 1),
  );
  const dummy = new THREE.Object3D();
  posts.forEach((post, index) => {
    dummy.position.set(post[0], post[1], groundDown(grid, post[0], post[1]) - 0.52);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
  });
  mesh.count = posts.length;
  mesh.name = "art-balustrade";
  mesh.castShadow = true;
  return mesh;
}

function palms(hero: MaleconHeroData, grid: TerrainGrid): THREE.Group {
  const group = new THREE.Group();
  group.name = "art-palms";
  const items = hero.props.filter((prop) => prop.kind === "palm");
  const trunk = new THREE.CylinderGeometry(0.16, 0.28, 8.5, 7);
  trunk.rotateX(Math.PI / 2);
  const trunks = new THREE.InstancedMesh(trunk, new THREE.MeshStandardMaterial({ color: 0x7e7366, roughness: 0.9 }), items.length);
  const frond = new THREE.PlaneGeometry(0.45, 3.4);
  frond.translate(0, 1.7, 0);
  const crowns = new THREE.InstancedMesh(
    frond,
    new THREE.MeshStandardMaterial({ color: 0x3b6b2e, roughness: 0.8, side: THREE.DoubleSide }),
    items.length * 8,
  );
  const dummy = new THREE.Object3D();
  items.forEach((prop, index) => {
    const down = groundDown(grid, prop.north, prop.east);
    const lean = ((index * 17) % 10) * 0.012;
    dummy.position.set(prop.north, prop.east, down - 4.25);
    dummy.rotation.set(0, 0, lean);
    dummy.updateMatrix();
    trunks.setMatrixAt(index, dummy.matrix);
    for (let k = 0; k < 8; k++) {
      dummy.position.set(prop.north, prop.east, down - 8.3);
      dummy.rotation.set(1.15, 0, (k / 8) * Math.PI * 2);
      dummy.updateMatrix();
      crowns.setMatrixAt(index * 8 + k, dummy.matrix);
    }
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
  keep.rotation.x = Math.PI / 2;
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
  plinth.rotation.x = Math.PI / 2;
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
    seat.rotation.x = Math.PI / 2;
    seat.position.set(site.north, site.east, down - 0.4 - tier * 0.45);
    group.add(seat);
  }
  for (let i = 0; i < 16; i++) {
    const angle = Math.PI * (i / 15);
    const north = site.north + Math.cos(angle) * 32;
    const east = site.east + Math.sin(angle) * 32;
    const pier = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 5), white);
    pier.rotation.x = Math.PI / 2;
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
  pedestal.rotation.x = Math.PI / 2;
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
    pylon.rotation.x = Math.PI / 2;
    pylon.position.set(north, east, backdrop.originElev - height - 9);
    group.add(pylon);
  });
  return group;
}
