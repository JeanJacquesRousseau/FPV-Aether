import { z } from "zod";
import { assetUrl } from "../assetUrl";
import { spawnAltitudeM } from "../coords/geo";

const frameSchema = z.object({
  world: z.literal("NED"),
  body: z.literal("FRD"),
  anchor: z.literal("origin"),
});

const spawnSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  lat: z.number().min(-90).max(90).nullable(),
  lon: z.number().min(-180).max(180).nullable(),
  altM: z.number(),
  headingDeg: z.number(),
  aglM: z.number().nonnegative(),
  terrainElevationM: z.number().optional(),
  source: z.string().min(1).optional(),
  validated: z.boolean().optional(),
});

const locationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(["procedural", "geodata"]),
  notes: z.string().min(1),
  frame: frameSchema,
  origin: z.object({
    lat: z.number().min(-90).max(90).nullable(),
    lon: z.number().min(-180).max(180).nullable(),
    elevationM: z.number(),
  }),
  defaultSpawnId: z.string().min(1),
  spawns: z.array(spawnSchema).min(1),
  manifestUrl: z.string().min(1).optional(),
  googleHeightOffsetM: z.number().optional(),
  landmark: z.string().min(1).optional(),
  hidden: z.boolean().optional(),
});

export const locationsCatalogSchema = z.object({
  version: z.literal(2),
  locations: z.array(locationSchema).min(1),
});

export type LocationSpawn = z.infer<typeof spawnSchema>;
export type LocationDefinition = z.infer<typeof locationSchema>;
export type LocationsCatalog = z.infer<typeof locationsCatalogSchema>;

export function resolveSpawn(location: LocationDefinition, spawnId?: string): LocationSpawn {
  const id = spawnId ?? location.defaultSpawnId;
  const found = location.spawns.find((spawn) => spawn.id === id);
  if (!found) {
    throw new Error(`Unknown spawn ${id} for location ${location.id}`);
  }
  return found;
}

export function parseLocationsCatalog(data: unknown): LocationsCatalog {
  const catalog = locationsCatalogSchema.parse(data);
  const locationIds = new Set<string>();
  const spawnIds = new Set<string>();
  for (const location of catalog.locations) {
    if (locationIds.has(location.id)) {
      throw new Error(`Duplicate location id: ${location.id}`);
    }
    locationIds.add(location.id);
    if (!location.spawns.some((spawn) => spawn.id === location.defaultSpawnId)) {
      throw new Error(`Location ${location.id} defaultSpawnId is not in spawns[]`);
    }
    if ("spawn" in (location as object) || "provisional" in (location as object)) {
      throw new Error(`Location ${location.id} uses the removed spawn/provisional fields`);
    }
    for (const spawn of location.spawns) {
      if (spawnIds.has(spawn.id)) {
        throw new Error(`Duplicate spawn id: ${spawn.id}`);
      }
      spawnIds.add(spawn.id);
      if (location.kind === "geodata") {
        if (spawn.lat === null || spawn.lon === null) {
          throw new Error(`Geodata spawn ${spawn.id} needs lat/lon`);
        }
        if (spawn.terrainElevationM === undefined) {
          throw new Error(`Geodata spawn ${spawn.id} needs terrainElevationM`);
        }
        const expected = spawnAltitudeM(spawn.terrainElevationM, spawn.aglM);
        if (Math.abs(spawn.altM - expected) > 0.05) {
          throw new Error(`Spawn ${spawn.id} altM must equal terrainElevationM + aglM`);
        }
      }
    }
    if (location.kind === "geodata") {
      if (location.origin.lat === null || location.origin.lon === null) {
        throw new Error(`Geodata location ${location.id} needs an origin`);
      }
    }
  }
  return catalog;
}

export async function loadLocationsCatalog(url = "/data/locations.json"): Promise<LocationsCatalog> {
  const response = await fetch(assetUrl(url));
  if (!response.ok) {
    throw new Error(`Failed to load locations catalog (${response.status})`);
  }
  return parseLocationsCatalog(await response.json());
}
