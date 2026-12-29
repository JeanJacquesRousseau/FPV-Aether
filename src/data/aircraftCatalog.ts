import { z } from "zod";

const rateAxisSchema = z.object({
  rcRate: z.number().positive(),
  superRate: z.number().min(0).max(0.99),
  expo: z.number().min(0).max(1),
});

export const aircraftSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  placeholder: z.boolean(),
  notes: z.string().min(1),
  massKg: z.number().positive(),
  frameSizeMm: z.number().positive(),
  armLengthM: z.number().positive(),
  propSizeIn: z.number().positive(),
  motorKv: z.number().positive(),
  cellCount: z.number().int().positive(),
  maxThrustN: z.number().positive(),
  dragLinear: z.number().nonnegative(),
  dragQuadratic: z.number().nonnegative(),
  rates: z.object({
    roll: rateAxisSchema,
    pitch: rateAxisSchema,
    yaw: rateAxisSchema,
  }),
  camera: z.object({
    uptiltDeg: z.number().min(0).max(60),
    fovHorizontalDeg: z.number().min(40).max(180),
  }),
  /** Official published figures when a real airframe is catalogued. */
  specSource: z.string().min(1).optional(),
  dimensionsMm: z
    .object({
      foldedLwh: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]),
      unfoldedWithPropellersLwh: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]),
    })
    .optional(),
  maxSpeedMs: z
    .object({
      ascent: z.number().positive(),
      descent: z.number().positive(),
      horizontal: z.number().positive(),
    })
    .optional(),
  flightModelId: z.string().min(1),
  /**
   * Optional glTF/GLB path or URL for the airframe mesh.
   * Omit it, or leave the file missing, and the renderer uses a primitive quad.
   */
  modelAsset: z.string().min(1).optional(),
});

export const aircraftCatalogSchema = z.object({
  version: z.number().int().positive(),
  aircraft: z.array(aircraftSchema).min(1),
});

export type RateAxis = z.infer<typeof rateAxisSchema>;
export type AircraftDefinition = z.infer<typeof aircraftSchema>;
export type AircraftCatalog = z.infer<typeof aircraftCatalogSchema>;

export function parseAircraftCatalog(data: unknown): AircraftCatalog {
  const catalog = aircraftCatalogSchema.parse(data);
  const ids = new Set<string>();
  for (const craft of catalog.aircraft) {
    if (ids.has(craft.id)) {
      throw new Error(`Duplicate aircraft id: ${craft.id}`);
    }
    ids.add(craft.id);
  }
  return catalog;
}

export async function loadAircraftCatalog(url = "/data/aircraft.json"): Promise<AircraftCatalog> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load aircraft catalog (${response.status})`);
  }
  return parseAircraftCatalog(await response.json());
}
