import { z } from "zod";

const spawnSchema = z.object({
  lat: z.number().min(-90).max(90).nullable(),
  lon: z.number().min(-180).max(180).nullable(),
  altM: z.number(),
  headingDeg: z.number(),
  aglM: z.number().nonnegative(),
});

export const locationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(["procedural", "tiles3d"]),
  provisional: z.boolean(),
  landmark: z.string().min(1).optional(),
  notes: z.string().min(1),
  spawn: spawnSchema,
});

export const locationsCatalogSchema = z.object({
  version: z.number().int().positive(),
  locations: z.array(locationSchema).min(1),
});

export type LocationDefinition = z.infer<typeof locationSchema>;
export type LocationsCatalog = z.infer<typeof locationsCatalogSchema>;

export function parseLocationsCatalog(data: unknown): LocationsCatalog {
  const catalog = locationsCatalogSchema.parse(data);
  const ids = new Set<string>();
  for (const location of catalog.locations) {
    if (ids.has(location.id)) {
      throw new Error(`Duplicate location id: ${location.id}`);
    }
    ids.add(location.id);
    if (location.kind === "tiles3d") {
      if (location.spawn.lat === null || location.spawn.lon === null) {
        throw new Error(`Tiles location ${location.id} needs lat/lon`);
      }
      if (!location.provisional) {
        throw new Error(`Tiles location ${location.id} must be marked provisional until surveyed`);
      }
    }
  }
  return catalog;
}

export async function loadLocationsCatalog(url = "/data/locations.json"): Promise<LocationsCatalog> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load locations catalog (${response.status})`);
  }
  return parseLocationsCatalog(await response.json());
}
