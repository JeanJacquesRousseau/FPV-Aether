import * as THREE from "three";
import { MATERIAL_TABLE } from "../../world/materials";
import { APPLY_MAP_MATERIAL_TABLE } from "../../environment/releasePreset";
import type { SurfaceMaterial } from "../../physics/types";
import { MATERIAL_TEXTURE_MEANS } from "./materialTextureMeans.generated";

/**
 * FPV Maps material table. Names assumed from the Malecón hero contract:
 * per-mesh tag or per-chunk id, plus a shared table of linear-RGB base albedo.
 */
export interface MapMaterialEntry {
  readonly baseAlbedoLinear: readonly [number, number, number];
  readonly roughness?: number;
  readonly textureRef?: string;
}

export type MapMaterialTable = Readonly<Record<string, MapMaterialEntry>>;

interface WorldMaterials {
  getMaterialTable?: () => MapMaterialTable;
  materialTable?: MapMaterialTable;
  getSurfaceMaterial?: (north: number, east: number) => SurfaceMaterial | null;
}

/** The landed Maps table (src/world/materials.ts), converted to the entry shape used here. */
export function mapsMaterialTable(): MapMaterialTable {
  const out: Record<string, MapMaterialEntry> = {};
  for (const [name, look] of Object.entries(MATERIAL_TABLE)) {
    out[name] = { baseAlbedoLinear: look.albedoLinear, roughness: look.roughness, textureRef: look.texture };
  }
  return out;
}

export function materialTableFromWorld(world: object): MapMaterialTable | null {
  const w = world as WorldMaterials;
  if (typeof w.getMaterialTable === "function") return w.getMaterialTable();
  if (w.materialTable) return w.materialTable;
  // Maps PR #11 ships MATERIAL_TABLE as a module export and getSurfaceMaterial on the world,
  // not as a table on the world object.
  if (APPLY_MAP_MATERIAL_TABLE && typeof w.getSurfaceMaterial === "function") return mapsMaterialTable();
  return null;
}

function tagOf(mesh: THREE.Mesh, material: THREE.Material): string | null {
  const tag = mesh.userData.materialId ?? mesh.userData.material ?? material.userData.materialId ?? material.name;
  return typeof tag === "string" && tag.length > 0 ? tag : null;
}

const textureMeanCache = new WeakMap<THREE.Texture, [number, number, number] | null>();
/** Runtime readbacks for textures missing from the generated table, shared by clones of one image. */
const urlMeanCache = new Map<string, [number, number, number] | null>();
const warnedKeys = new Set<string>();

/**
 * Asset path of a texture image relative to the app base, e.g. "maps/puerto-plata/textures/asphalt_03.webp".
 * Null for images without a URL (canvas, data textures).
 */
export function textureAssetKey(texture: THREE.Texture): string | null {
  const image = texture.image as { currentSrc?: string; src?: string } | undefined;
  const src = image?.currentSrc || image?.src;
  if (typeof src !== "string" || src.length === 0 || src.startsWith("data:") || src.startsWith("blob:")) return null;
  let pathname = src;
  try {
    pathname = new URL(src, "http://localhost/").pathname;
  } catch {
    // keep the raw string
  }
  pathname = decodeURIComponent(pathname);
  const i = pathname.indexOf("maps/");
  return i >= 0 ? pathname.slice(i) : pathname.replace(/^\/+/, "");
}

/** Precomputed mean for this texture, or undefined when the generated table has no entry. */
export function precomputedTextureMean(texture: THREE.Texture): readonly [number, number, number] | undefined {
  const key = textureAssetKey(texture);
  return key ? MATERIAL_TEXTURE_MEANS[key] : undefined;
}

/** Mean linear colour of a texture image, so a tint can bring the textured mean to the table albedo. */
function textureMeanLinear(texture: THREE.Texture): readonly [number, number, number] | null {
  if (textureMeanCache.has(texture)) return textureMeanCache.get(texture) ?? null;
  // Build-time means (scripts/generate-material-texture-means.mjs) keep the canvas readback off startup.
  const precomputed = precomputedTextureMean(texture);
  if (precomputed) {
    textureMeanCache.set(texture, [precomputed[0], precomputed[1], precomputed[2]]);
    return precomputed;
  }
  const key = textureAssetKey(texture);
  if (key && urlMeanCache.has(key)) {
    const cached = urlMeanCache.get(key) ?? null;
    textureMeanCache.set(texture, cached);
    return cached;
  }
  if (typeof document !== "undefined" && !warnedKeys.has(key ?? texture.name)) {
    warnedKeys.add(key ?? texture.name);
    console.warn("[environment] no precomputed texture mean for " + (key ?? (texture.name || "unnamed texture")) + "; reading it back at runtime. Regenerate with scripts/generate-material-texture-means.mjs.");
  }
  const computed = textureMeanLinearReadback(texture);
  if (key) urlMeanCache.set(key, computed);
  return computed;
}

/** Runtime fallback: mean linear colour from a 32x32 canvas readback of the texture image. */
export function textureMeanLinearReadback(texture: THREE.Texture): [number, number, number] | null {
  const image = texture.image as { width?: number; height?: number } | undefined;
  if (!image || !image.width || !image.height || typeof document === "undefined") return null;
  let mean: [number, number, number] | null = null;
  try {
    const canvas = document.createElement("canvas");
    const size = 32;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(image as CanvasImageSource, 0, 0, size, size);
      const data = ctx.getImageData(0, 0, size, size).data;
      const sum = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) {
        for (let c = 0; c < 3; c++) {
          const x = data[i + c]! / 255;
          sum[c]! += x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
        }
      }
      const n = data.length / 4;
      mean = [sum[0]! / n, sum[1]! / n, sum[2]! / n];
    }
  } catch {
    mean = null;
  }
  textureMeanCache.set(texture, mean);
  return mean;
}

function applyEntry(material: THREE.MeshStandardMaterial, entry: MapMaterialEntry): void {
  const [r, g, b] = entry.baseAlbedoLinear;
  if (material.map) {
    // The texture already carries colour. Tint it so the mean of texture × tint equals the table albedo.
    const mean = textureMeanLinear(material.map);
    if (!mean) return;
    material.color.setRGB(
      THREE.MathUtils.clamp(r / Math.max(mean[0], 1e-3), 0, 4),
      THREE.MathUtils.clamp(g / Math.max(mean[1], 1e-3), 0, 4),
      THREE.MathUtils.clamp(b / Math.max(mean[2], 1e-3), 0, 4),
      THREE.LinearSRGBColorSpace,
    );
  } else {
    material.color.setRGB(r, g, b, THREE.LinearSRGBColorSpace);
  }
  if (entry.roughness !== undefined) material.roughness = entry.roughness;
  material.userData.mapAlbedoApplied = true;
}

/** Terrain chunks carry no material tag; classify them from the Maps surface raster. */
function terrainEntryFromRaster(
  mesh: THREE.Mesh,
  world: WorldMaterials | undefined,
  table: MapMaterialTable,
): MapMaterialEntry | null {
  if (!world || typeof world.getSurfaceMaterial !== "function") return null;
  if (!mesh.name.startsWith("terrain-")) return null;
  const position = mesh.geometry.getAttribute("position");
  if (!position || position.count === 0) return null;
  mesh.updateWorldMatrix(true, false);
  const counts = new Map<string, number>();
  const v = new THREE.Vector3();
  const step = Math.max(1, Math.floor(position.count / 64));
  for (let i = 0; i < position.count; i += step) {
    v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    const m = world.getSurfaceMaterial(-v.z, v.x);
    if (m && m !== "water") counts.set(m, (counts.get(m) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestN = 0;
  for (const [m, n] of counts) if (n > bestN) { best = m; bestN = n; }
  return best ? table[best] ?? null : null;
}

const ART_TAGS: Record<string, string> = {
  "art-road": "asphalt",
  "art-promenade": "concrete",
  "art-seawall": "landmark",
};

/** Apply linear base albedo and roughness when the Maps table and a material tag are present. */
export function applyMapMaterialAlbedos(root: THREE.Object3D, table: MapMaterialTable | null, world?: object): number {
  if (!table) return 0;
  let applied = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (/^collision-/.test(mesh.name)) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of mats) {
      if (!(material instanceof THREE.MeshStandardMaterial)) continue;
      if (material.userData.mapAlbedoApplied === true) continue;
      if (material.userData.surface === "water" || mesh.userData.surface === "water") continue;
      if (material.userData.calmSeaUniforms !== undefined) continue;
      let tag = tagOf(mesh, material);
      if (tag && !(tag in table)) tag = null;
      const artTag = ART_TAGS[mesh.name];
      let entry = artTag ? table[artTag] : tag ? table[tag] : undefined;
      if (!entry) entry = terrainEntryFromRaster(mesh, world as WorldMaterials | undefined, table) ?? undefined;
      if (!entry) continue;
      // Buildings use vertex colours for their palette; leave them.
      if (mesh.name.startsWith("buildings-")) continue;
      applyEntry(material, entry);
      if (material.userData.mapAlbedoApplied === true) applied++;
    }
  });
  return applied;
}

/** Mean linear albedo of the table, used as the sky ground albedo when Maps supplies one. */
export function meanTableAlbedo(table: MapMaterialTable | null): number | null {
  if (!table) return null;
  const values = Object.values(table);
  if (values.length === 0) return null;
  let sum = 0;
  for (const entry of values) {
    const [r, g, b] = entry.baseAlbedoLinear;
    sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  return sum / values.length;
}
