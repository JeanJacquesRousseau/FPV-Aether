/**
 * Per-aircraft parameter contract consumed by the flight physics.
 * Owner of this contract: FPV Physics. Owner of the values: FPV Drone Models.
 * JSON files use exactly this shape (SI units, see aircraft-params.schema.md).
 * Conventions: world NED, body FRD, quaternion [w,x,y,z] body->world.
 */

export type AircraftClass =
  | "freestyle5" | "race5" | "cinewhoop" | "tinywhoop" | "longrange7"
  | "dji_fpv" | "dji_camera";

export type FlightModeId =
  | "acro"      // rate mode (Betaflight acro / DJI Manual)
  | "angle"     // self-levelling, stick -> tilt angle
  | "cine"      // GPS stabilised, slow
  | "normal"    // GPS stabilised
  | "sport";    // GPS stabilised, fast

export type Provenance = "measured" | "manufacturer" | "derived" | "estimate";

/** Where a value came from, keyed by dotted field path, e.g. "mass.auwKg". */
export interface ParamSource {
  provenance: Provenance;
  source: string;      // URL, document, or derivation text
  note?: string;
}

export interface ModeLimits {
  mode: FlightModeId;
  /** Horizontal speed cap, m/s. Omit for acro/manual (no cap). */
  maxHorizontalSpeedMps?: number;
  maxAscentSpeedMps?: number;
  maxDescentSpeedMps?: number;
  /** Max tilt (pitch/roll) in stabilised modes, degrees. */
  maxTiltDeg?: number;
  /** Max yaw rate commanded by full yaw stick, deg/s. */
  maxYawRateDps?: number;
}

export interface AircraftParams {
  schemaVersion: 1;
  id: string;
  displayName: string;
  class: AircraftClass;
  /** True if the example set is provisional/reference only. */
  provisional: boolean;

  mass: {
    /** All-up weight including battery, kg. */
    auwKg: number;
  };

  geometry: {
    /** Optional contact geometry, body FRD metres relative to CG. */
    contact?: {
      motorBellRadiusM?: number;
      motorZM?: number;
      frameBottomZM?: number;
      frameRadiusM?: number;
      landingGear?: { x: number; y: number; z: number; radiusM?: number }[];
      /** Supporting sphere centres; default radius 0.005 m. Replaces DJI FPV default feet. */
      feet?: { x: number; y: number; z: number; radiusM?: number }[];
    };
    /** Motor-to-motor diagonal (wheelbase), m. */
    wheelbaseM: number;
    propDiameterM: number;
    /** Motor layout. Only "quadX" is supported in v1. */
    layout: "quadX";
    /** true = Betaflight default "props in" (front props spin toward the nose centreline). */
    propsIn: boolean;
  };

  /** Inertia tensor about CG in body FRD, kg·m². Products of inertia optional (default 0). */
  inertia: {
    ixx: number;
    iyy: number;
    izz: number;
    ixy?: number;
    ixz?: number;
    iyz?: number;
  };

  propulsion: {
    motorKv: number;                 // rpm/V, informational
    /** Thrust coefficient: T = kT * omega^2, N/(rad/s)^2, per rotor, static. */
    kT: number;
    /** Reaction torque coefficient: Q = kQ * omega^2, N·m/(rad/s)^2. */
    kQ: number;
    /** Steady max rotor speed at reference voltage under load, rad/s. */
    maxOmegaRadS: number;
    /** Pack voltage at which maxOmegaRadS was measured/defined, V. omega scales with V/vRef. */
    referenceVoltageV: number;
    /** First-order motor+prop speed lag, s. */
    motorTimeConstantUpS: number;
    motorTimeConstantDownS: number;
    /** Rotating inertia of motor bell + prop about shaft, kg·m² (yaw reaction from rotor acceleration). */
    rotorInertiaKgM2: number;
    /** Motor output at zero throttle when armed (Betaflight idle), 0..0.2. */
    idleOutput: number;
    /** Electrical efficiency motor+ESC, used for current estimate, 0..1. */
    electricalEfficiency: number;
    /** Optional: thrust loss factor with axial inflow, 1/(m/s). T *= max(0, 1 - k*max(0, v_axial)). */
    axialInflowLossPerMps?: number;
  };

  aero: {
    /** Quadratic body drag coefficients per body axis, N/(m/s)^2: F_i = -kQuad_i * v_i * |v_i|. */
    quadDrag: { x: number; y: number; z: number };
    /** Linear rotor drag (H-force) per body axis, N/(m/s): F_i = -kLin_i * v_i. Scaled by mean rotor speed / hover rotor speed if rotorDragScalesWithRpm. */
    linRotorDrag: { x: number; y: number; z: number };
    rotorDragScalesWithRpm: boolean;
  };

  battery: {
    chemistry: "lipo" | "lihv" | "liion";
    cells: number;
    capacityMah: number;
    /** Pack internal resistance, ohm. */
    internalResistanceOhm: number;
    /** Per-cell open-circuit voltage vs SoC, sorted by soc ascending, soc in [0,1]. */
    ocvCurvePerCell: { soc: number; volts: number }[];
    /** Avionics/VTX/camera load, W. */
    auxiliaryPowerW: number;
    /** Usable fraction of capacity before cutoff, 0..1. */
    usableFraction: number;
  };

  control: {
    /** Flight controller style. "betaflight" = rates + PID as Betaflight; "dji" = GPS modes + DJI Manual. */
    firmware: "betaflight" | "dji";
    modes: ModeLimits[];
    defaultMode: FlightModeId;
    rates: {
      type: "betaflight" | "actual";
      /** Per axis [roll, pitch, yaw]. Values are the Betaflight configurator numbers. */
      rcRate: [number, number, number];
      superRate: [number, number, number];
      expo: [number, number, number];
    };
    /** Betaflight PID numbers [P, I, D, F] per axis. */
    pid: {
      roll: [number, number, number, number];
      pitch: [number, number, number, number];
      yaw: [number, number, number, number];
      /** LEVEL P (angle mode), Betaflight default 50. */
      levelP: number;
    };
    airmode: boolean;
    /** Gyro PT1 lowpass cutoff, Hz; 0 disables. */
    gyroLpfHz: number;
    /** GPS-mode controller gains (optional; physics defaults used if absent). */
    gpsController?: {
      velocityP: number;        // 1/s
      velocityI: number;        // 1/s^2
      attitudeP: number;        // 1/s
      maxHorizontalAccelMps2: number;
      maxVerticalAccelMps2: number;
    };
    /** Optional vertical setpoint shaper (v1.3.3). Engineering estimates. Enabled by default on DJI FPV; supplying this object enables it on other aircraft. */
    gps?: {
      /** Engineering estimate. Vertical acceleration/deceleration limit, m/s². A number applies to all GPS modes. Defaults: cine 7.5, normal 7.5, sport 8.0. */
      verticalDecelMaxMps2?: number | { cine?: number; normal?: number; sport?: number };
      /** Engineering estimate. Vertical jerk limit, m/s³. Default 35. */
      verticalJerkMaxMps3?: number;
      /** Engineering estimate. Braking jerk = max(base jerk, factor × aMax² / |v0|).
       *  0 disables adaptive braking jerk. Default 4.2 on DJI FPV, 0 otherwise. */
      verticalBrakeJerkFactor?: number;
    };
  };

  sources?: Record<string, ParamSource>;
}
