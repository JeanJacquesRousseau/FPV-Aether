import * as THREE from "three";

/**
 * Optional FPV Maps material table. Names assumed from the Malecón hero contract:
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
}

export function materialTableFromWorld(world: object): MapMaterialTable | null {
  const w = world as WorldMaterials;
  if (typeof w.getMaterialTable === "function") return w.getMaterialTable();
  if (w.materialTable) return w.materialTable;
  return null;
}

function tagOf(mesh: THREE.Mesh, material: THREE.Material): string | null {
  const tag = mesh.userData.materialId ?? mesh.userData.material ?? material.userData.materialId ?? material.name;
  return typeof tag === "string" && tag.length > 0 ? tag : null;
}

/** Apply linear base albedo and roughness when the Maps table and a material tag are present. */
export function applyMapMaterialAlbedos(root: THREE.Object3D, table: MapMaterialTable | null): number {
  if (!table) return 0;
  let applied = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of mats) {
      if (!(material instanceof THREE.MeshStandardMaterial)) continue;
      if (material.userData.surface === "water" || mesh.userData.surface === "water") continue;
      const tag = tagOf(mesh, material);
      const entry = tag ? table[tag] : undefined;
      if (!entry) continue;
      const [r, g, b] = entry.baseAlbedoLinear;
      material.color.setRGB(r, g, b, THREE.LinearSRGBColorSpace);
      if (entry.roughness !== undefined) material.roughness = entry.roughness;
      applied++;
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
