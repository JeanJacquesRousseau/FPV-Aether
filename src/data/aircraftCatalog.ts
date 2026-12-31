import { z } from "zod";
import { assetUrl } from "../assetUrl";
import {
  AIRCRAFT_CLASSES,
  aircraftParamsSchema,
  aircraftRatesSchema,
  type AircraftClass,
  type AircraftParams,
  type AircraftRates,
  type Vec3Tuple,
} from "./aircraftParams";

export type { AircraftClass, AircraftParams, AircraftRates, Vec3Tuple };

/** Previous seed ids, including the Mini 3 rename, still resolve. */
export const AIRCRAFT_ID_ALIASES: Record<string, string> = {
  "dji-mini-fpv": "dji-mini-3",
  "freestyle-5in": "generic-5-freestyle",
  "cinewhoop-3in": "generic-3-cinewhoop",
  "tinywhoop-65mm": "generic-tiny-whoop",
  "longrange-7in": "generic-7-long-range",
};

export const DEFAULT_AIRCRAFT_ID = "generic-5-freestyle";
export const FALLBACK_AIRCRAFT_ID = "dji-avata-2";
export const DETAILED_FLIGHT_MODEL_ID = "aether-physics-v1";
export const PLACEHOLDER_FLIGHT_MODEL_ID = "placeholder-quad";

const APPROVED_LICENSE_TOKENS = [
  "cc0",
  "cc0-1.0",
  "public domain",
  "public-domain",
  "pd",
  "cc by",
  "cc-by",
  "cc by 4.0",
  "cc-by-4.0",
  "cc by 3.0",
  "cc-by-3.0",
  "project-owned",
  "project owned",
];

const vec3Tuple = z.tuple([z.number(), z.number(), z.number()]);

const licenseSchema = z
  .looseObject({
    sourceUrl: z.string().min(1),
    author: z.string().min(1),
    license: z.string().min(1),
    licenseUrl: z.string().min(1),
    attribution: z.string().min(1),
    approved: z.boolean(),
  })
  .nullable();

const lodSchema = z.looseObject({
  level: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  distanceM: z.number().nonnegative(),
  assetPath: z.string().min(1).nullable(),
  maxTriangles: z.number().int().positive(),
  castShadow: z.boolean(),
});

const propellerSchema = z.looseObject({
  motorIndex: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
  node: z.string().min(1),
  positionM: vec3Tuple,
  diameterM: z.number().positive(),
  blades: z.number().int().positive(),
  spinAxis: vec3Tuple,
  direction: z.enum(["clockwise", "counterclockwise"]),
  rotationSign: z.union([z.literal(-1), z.literal(1)]),
});

const ledSchema = z.looseObject({
  name: z.string().min(1),
  node: z.string().min(1),
  positionM: vec3Tuple,
  color: z.string().min(1),
  role: z.enum(["status", "orientation"]),
});

const visualSchema = z.looseObject({
  fallback: z.literal("procedural"),
  proceduralShape: z.string().min(1),
  primaryColor: z.string().min(1),
  ducts: z.boolean(),
  ductGeometry: z
    .looseObject({
      segmentsByLod: z.tuple([z.number().int().min(3), z.number().int().min(3), z.number().int().min(3)]),
      tipClearanceM: z.number().positive(),
      innerRadiusM: z.number().positive(),
      wallThicknessM: z.number().positive(),
      outerRadiusM: z.number().positive(),
      outerSupportLengthM: z.number().positive(),
      outerSupportWidthM: z.number().positive(),
      adjacentGapM: z.number(),
      mergedShroud: z.boolean(),
    })
    .optional(),
  transform: z.looseObject({
    units: z.literal("m"),
    upAxis: z.literal("+Y"),
    forwardAxis: z.literal("-Z"),
    rightAxis: z.literal("+X"),
    origin: z.literal("center_of_mass"),
    scale: z.tuple([z.literal(1), z.literal(1), z.literal(1)]),
    groundOffsetM: z.number().nonnegative(),
  }),
  envelopeM: z.looseObject({
    length: z.number().positive(),
    width: z.number().positive(),
    height: z.number().positive(),
  }),
  lods: z.array(lodSchema).length(3),
  license: licenseSchema,
  propellers: z.array(propellerSchema).length(4),
  leds: z.array(ledSchema),
});

const cameraSchema = z.looseObject({
  node: z.string().min(1),
  positionM: vec3Tuple,
  uptiltDeg: z.number().min(-90).max(90),
  minTiltDeg: z.number().min(-90).max(90),
  maxTiltDeg: z.number().min(-90).max(90),
  mountType: z.enum(["fixed", "gimbal-1axis", "gimbal-3axis"]),
  stabilized: z.boolean(),
  fovHorizontalDeg: z.number().min(5).max(180),
  publishedFovDeg: z.number().positive(),
  lenses: z
    .array(
      z.looseObject({
        name: z.string().min(1),
        publishedFovDeg: z.number().positive(),
        fovHorizontalDeg: z.number().min(5).max(180),
      }),
    )
    .min(1),
});

export const aircraftSchema = z
  .looseObject({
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
    rates: aircraftRatesSchema,
    camera: cameraSchema,
    specSource: z.string().min(1).optional(),
    dimensionsMm: z
      .looseObject({
        foldedLwh: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]),
        unfoldedWithPropellersLwh: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]),
      })
      .optional(),
    maxSpeedMs: z
      .looseObject({
        ascent: z.number().positive(),
        descent: z.number().positive(),
        horizontal: z.number().positive(),
      })
      .optional(),
    flightModelId: z.string().min(1),
    modelAsset: z.string().min(1).optional(),
    active: z.boolean(),
    mainLineup: z.boolean(),
    class: z.enum(AIRCRAFT_CLASSES),
    djiEquivalent: z.string().min(1).nullable(),
    physics: aircraftParamsSchema,
    sources: z.array(z.string().min(1)),
    visual: visualSchema,
  })
  .superRefine((craft, ctx) => {
    if (craft.camera.minTiltDeg > craft.camera.uptiltDeg || craft.camera.uptiltDeg > craft.camera.maxTiltDeg) {
      ctx.addIssue({
        code: "custom",
        message: `Camera tilt ${craft.camera.uptiltDeg} is outside ${craft.camera.minTiltDeg}..${craft.camera.maxTiltDeg}`,
        path: ["camera", "uptiltDeg"],
      });
    }
    if (craft.camera.minTiltDeg > craft.camera.maxTiltDeg) {
      ctx.addIssue({
        code: "custom",
        message: "camera.minTiltDeg must be <= camera.maxTiltDeg",
        path: ["camera", "minTiltDeg"],
      });
    }
    if (craft.physics.id !== craft.id) {
      ctx.addIssue({
        code: "custom",
        message: `physics.id ${craft.physics.id} does not match aircraft id ${craft.id}`,
        path: ["physics", "id"],
      });
    }
    if (JSON.stringify(craft.rates) !== JSON.stringify(craft.physics.control.rates)) {
      ctx.addIssue({
        code: "custom",
        message: "rates must match physics.control.rates",
        path: ["rates"],
      });
    }

    const lods = craft.visual.lods;
    if (lods[0]?.level !== 0 || lods[0]?.distanceM !== 0) {
      ctx.addIssue({
        code: "custom",
        message: "visual.lods[0] must be level 0 at distance 0",
        path: ["visual", "lods", 0],
      });
    }
    for (let i = 1; i < lods.length; i++) {
      const prev = lods[i - 1];
      const current = lods[i];
      if (!prev || !current || current.distanceM <= prev.distanceM) {
        ctx.addIssue({
          code: "custom",
          message: "visual.lods distances must be strictly increasing",
          path: ["visual", "lods", i, "distanceM"],
        });
      }
    }

    const motorIds = new Set<number>();
    for (const [index, prop] of craft.visual.propellers.entries()) {
      if (motorIds.has(prop.motorIndex)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate propeller motorIndex ${prop.motorIndex}`,
          path: ["visual", "propellers", index, "motorIndex"],
        });
      }
      motorIds.add(prop.motorIndex);
      const expectedSign = prop.direction === "clockwise" ? -1 : 1;
      if (prop.rotationSign !== expectedSign) {
        ctx.addIssue({
          code: "custom",
          message: `rotationSign ${prop.rotationSign} does not match ${prop.direction} viewed from above`,
          path: ["visual", "propellers", index, "rotationSign"],
        });
      }
      const axisLen = Math.hypot(prop.spinAxis[0], prop.spinAxis[1], prop.spinAxis[2]);
      if (Math.abs(axisLen - 1) > 1e-3) {
        ctx.addIssue({
          code: "custom",
          message: "spinAxis must be a unit vector",
          path: ["visual", "propellers", index, "spinAxis"],
        });
      }
    }

    const assetPaths = [
      craft.modelAsset,
      ...craft.visual.lods.map((lod) => lod.assetPath),
    ].filter((path): path is string => typeof path === "string" && path.length > 0);

    if (assetPaths.length > 0) {
      const license = craft.visual.license;
      if (!license) {
        ctx.addIssue({
          code: "custom",
          message: "External assets require an approved visual.license record",
          path: ["visual", "license"],
        });
      } else {
        if (!license.approved) {
          ctx.addIssue({
            code: "custom",
            message: "External assets require visual.license.approved = true",
            path: ["visual", "license", "approved"],
          });
        }
        if (isNoncommercialLicense(license.license)) {
          ctx.addIssue({
            code: "custom",
            message: `Noncommercial or restricted license rejected: ${license.license}`,
            path: ["visual", "license", "license"],
          });
        } else if (!isApprovedLicense(license.license)) {
          ctx.addIssue({
            code: "custom",
            message: `License is not approved for commercial use: ${license.license}`,
            path: ["visual", "license", "license"],
          });
        }
      }
    } else if (craft.visual.license && isNoncommercialLicense(craft.visual.license.license)) {
      ctx.addIssue({
        code: "custom",
        message: `Noncommercial or restricted license rejected: ${craft.visual.license.license}`,
        path: ["visual", "license", "license"],
      });
    }
  });

export const aircraftCatalogSchema = z.looseObject({
  version: z.number().int().positive(),
  aircraft: z.array(aircraftSchema).min(1),
  mainLineup: z.array(z.string().min(1)).optional(),
  archivedAlternates: z.array(z.string().min(1)).optional(),
});

export type AircraftLicense = NonNullable<z.infer<typeof licenseSchema>>;
export type AircraftVisual = z.infer<typeof visualSchema>;
export type AircraftCamera = z.infer<typeof cameraSchema>;
export type AircraftDefinition = z.infer<typeof aircraftSchema>;
export type AircraftCatalog = z.infer<typeof aircraftCatalogSchema>;

export function normalizeLicenseName(license: string): string {
  return license.trim().toLowerCase().replace(/[_]+/g, " ").replace(/\s+/g, " ");
}

export function isNoncommercialLicense(license: string): boolean {
  const normalized = normalizeLicenseName(license);
  return (
    /\bnc\b/.test(normalized) ||
    normalized.includes("noncommercial") ||
    normalized.includes("non-commercial") ||
    normalized.includes("non commercial") ||
    /\bnd\b/.test(normalized) ||
    normalized.includes("noderiv") ||
    normalized.includes("no derivatives") ||
    /\bsa\b/.test(normalized) ||
    normalized.includes("sharealike") ||
    normalized.includes("share-alike") ||
    normalized.includes("editorial")
  );
}

export function isApprovedLicense(license: string): boolean {
  if (isNoncommercialLicense(license)) return false;
  const normalized = normalizeLicenseName(license);
  return APPROVED_LICENSE_TOKENS.some((token) => normalized === token || normalized.startsWith(`${token} `));
}

export function resolveAircraftId(id: string): string {
  return AIRCRAFT_ID_ALIASES[id] ?? id;
}

export function findAircraft(catalog: AircraftCatalog, id: string): AircraftDefinition | undefined {
  const resolved = resolveAircraftId(id);
  return catalog.aircraft.find((item) => item.id === resolved);
}

export function selectableAircraft(catalog: AircraftCatalog): AircraftDefinition[] {
  const active = catalog.aircraft.filter((item) => item.active);
  const lineup = catalog.mainLineup ?? [];
  const ranked = [...active].sort((a, b) => {
    const ai = lineup.indexOf(a.id);
    const bi = lineup.indexOf(b.id);
    const aRank = ai === -1 ? Number.POSITIVE_INFINITY : ai;
    const bRank = bi === -1 ? Number.POSITIVE_INFINITY : bi;
    if (aRank !== bRank) return aRank - bRank;
    if (a.mainLineup !== b.mainLineup) return a.mainLineup ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return ranked;
}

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
  const response = await fetch(assetUrl(url));
  if (!response.ok) {
    throw new Error(`Failed to load aircraft catalog (${response.status})`);
  }
  return parseAircraftCatalog(await response.json());
}
