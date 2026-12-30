import type { SurfaceMaterial } from "../physics/types";
import table from "./materials.json";

/** Linear RGB albedo, roughness, and a texture reference shared by rendering, physics, and environment. */
export interface MaterialLook {
  id: number;
  albedoLinear: [number, number, number];
  roughness: number;
  texture: string;
}

export const MATERIAL_TABLE = table as Record<SurfaceMaterial, MaterialLook>;

export const MATERIAL_BY_ID: Record<number, SurfaceMaterial> = Object.fromEntries(
  Object.entries(MATERIAL_TABLE).map(([name, look]) => [look.id, name as SurfaceMaterial]),
);

export function materialId(material: SurfaceMaterial): number {
  return MATERIAL_TABLE[material].id;
}
