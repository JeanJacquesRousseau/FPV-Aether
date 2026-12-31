import { z } from "zod";

export const AIRCRAFT_CLASSES = [
  "freestyle5",
  "race5",
  "cinewhoop",
  "tinywhoop",
  "longrange7",
  "dji_fpv",
  "dji_camera",
] as const;

export type AircraftClass = (typeof AIRCRAFT_CLASSES)[number];

export const FLIGHT_MODES = ["acro", "angle", "cine", "normal", "sport"] as const;
export type FlightModeId = (typeof FLIGHT_MODES)[number];

const axisTriple = z.tuple([z.number(), z.number(), z.number()]);

const paramSourceSchema = z
  .looseObject({
    provenance: z.enum(["measured", "manufacturer", "derived", "estimate"]),
    source: z.string().min(1),
    note: z.string().optional(),
  });

const modeLimitsSchema = z.looseObject({
  mode: z.enum(FLIGHT_MODES),
  maxHorizontalSpeedMps: z.number().positive().optional(),
  maxAscentSpeedMps: z.number().positive().optional(),
  maxDescentSpeedMps: z.number().positive().optional(),
  maxTiltDeg: z.number().positive().optional(),
  maxYawRateDps: z.number().positive().optional(),
});

export const aircraftRatesSchema = z.looseObject({
  type: z.enum(["betaflight", "actual"]),
  rcRate: axisTriple,
  superRate: axisTriple,
  expo: axisTriple,
});

export const aircraftParamsSchema = z.looseObject({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  displayName: z.string().min(1),
  class: z.enum(AIRCRAFT_CLASSES),
  provisional: z.boolean(),
  mass: z.looseObject({
    auwKg: z.number().positive(),
  }),
  geometry: z.looseObject({
    wheelbaseM: z.number().positive(),
    propDiameterM: z.number().positive(),
    layout: z.literal("quadX"),
    propsIn: z.boolean(),
    contact: z
      .looseObject({
        frameBottomZM: z.number().optional(),
        frameRadiusM: z.number().positive().optional(),
        motorBellRadiusM: z.number().positive().optional(),
        motorZM: z.number().optional(),
        feet: z
          .array(
            z.looseObject({
              x: z.number().min(-0.5).max(0.5),
              y: z.number().min(-0.5).max(0.5),
              z: z.number().min(-0.5).max(0.5),
              radiusM: z.number().min(0.001).max(0.05).optional(),
            }),
          )
          .optional(),
        landingGear: z
          .array(
            z.looseObject({
              x: z.number(),
              y: z.number(),
              z: z.number(),
              radiusM: z.number().positive(),
            }),
          )
          .optional(),
      })
      .optional(),
  }),
  inertia: z.looseObject({
    ixx: z.number().positive(),
    iyy: z.number().positive(),
    izz: z.number().positive(),
    ixy: z.number().optional(),
    ixz: z.number().optional(),
    iyz: z.number().optional(),
  }),
  propulsion: z.looseObject({
    motorKv: z.number().positive(),
    kT: z.number().positive(),
    kQ: z.number().positive(),
    maxOmegaRadS: z.number().positive(),
    referenceVoltageV: z.number().positive(),
    motorTimeConstantUpS: z.number().positive(),
    motorTimeConstantDownS: z.number().positive(),
    rotorInertiaKgM2: z.number().positive(),
    idleOutput: z.number().min(0).max(0.2),
    electricalEfficiency: z.number().min(0).max(1),
    axialInflowLossPerMps: z.number().nonnegative().optional(),
  }),
  aero: z.looseObject({
    quadDrag: z.looseObject({
      x: z.number().nonnegative(),
      y: z.number().nonnegative(),
      z: z.number().nonnegative(),
    }),
    linRotorDrag: z.looseObject({
      x: z.number().nonnegative(),
      y: z.number().nonnegative(),
      z: z.number().nonnegative(),
    }),
    rotorDragScalesWithRpm: z.boolean(),
  }),
  battery: z.looseObject({
    chemistry: z.enum(["lipo", "lihv", "liion"]),
    cells: z.number().int().positive(),
    capacityMah: z.number().positive(),
    internalResistanceOhm: z.number().positive(),
    ocvCurvePerCell: z
      .array(
        z.looseObject({
          soc: z.number().min(0).max(1),
          volts: z.number().positive(),
        }),
      )
      .min(2),
    auxiliaryPowerW: z.number().nonnegative(),
    usableFraction: z.number().min(0).max(1),
  }),
  control: z.looseObject({
    firmware: z.enum(["betaflight", "dji"]),
    modes: z.array(modeLimitsSchema).min(1),
    defaultMode: z.enum(FLIGHT_MODES),
    rates: aircraftRatesSchema,
    pid: z.looseObject({
      roll: z.tuple([z.number(), z.number(), z.number(), z.number()]),
      pitch: z.tuple([z.number(), z.number(), z.number(), z.number()]),
      yaw: z.tuple([z.number(), z.number(), z.number(), z.number()]),
      levelP: z.number(),
    }),
    airmode: z.boolean(),
    gyroLpfHz: z.number().nonnegative(),
    gpsController: z
      .looseObject({
        velocityP: z.number(),
        velocityI: z.number(),
        attitudeP: z.number(),
        maxHorizontalAccelMps2: z.number(),
        maxVerticalAccelMps2: z.number(),
      })
      .optional(),
    gps: z
      .looseObject({
        verticalDecelMaxMps2: z.union([
          z.number(),
          z.looseObject({
            cine: z.number().optional(),
            normal: z.number().optional(),
            sport: z.number().optional(),
          }),
        ]).optional(),
        verticalJerkMaxMps3: z.number().optional(),
        verticalBrakeJerkFactor: z.number().min(0).max(20).optional(),
      })
      .optional(),
  }),
  sources: z.record(z.string(), paramSourceSchema).optional(),
});

export type AircraftParams = z.infer<typeof aircraftParamsSchema>;
export type AircraftRates = z.infer<typeof aircraftRatesSchema>;
export type Vec3Tuple = [number, number, number];
