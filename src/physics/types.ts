import type { AircraftDefinition } from "../data/aircraftCatalog";
import type { RenderBasis } from "./frames";
import type { Environment } from "../environment/types";
import type { Quat, Vec3 } from "./math";

export type { Quat, Vec3 };

/** Pilot commands after input mapping. Sticks are -1..1, throttle is 0..1. */
export interface FlightInputs {
  throttle: number;
  roll: number;
  pitch: number;
  yaw: number;
  armed: boolean;
  environment: Environment;
}

export type SurfaceKind = "terrain" | "building" | "landmark" | "water" | "vegetation" | "prop";

export interface CollisionHit {
  point: Vec3;
  normal: Vec3;
  distance: number;
  /** Present once a world tags hits. PR #3 uses `water` for sea and inland water. */
  surface?: SurfaceKind;
}

/** World queries used by the flight model. Implementations must be deterministic for a given loaded scene. */
export interface CollisionWorld {
  /** Ground down-coordinate at the given north/east position, meters. */
  getGroundHeight(north: number, east: number): number;
  queryCollision(
    origin: Vec3,
    direction: Vec3,
    maxDistance: number,
  ): CollisionHit | null;
  /**
   * Optional water-surface altitude in meters, up-positive.
   * Used until PR #3's water flag is on this stack.
   */
  waterLevelAt?(north: number, east: number): number | null;
  /** Optional PR #3 ground sample. `water` marks a crash surface. */
  sampleGround?(north: number, east: number): { water?: boolean; surface?: string | null };
}

export interface RigidBodyState {
  position: Vec3;
  velocity: Vec3;
  orientation: Quat;
  /** Body rates, rad/s, FRD: +X roll, +Y pitch, +Z yaw. */
  angularVelocity: Vec3;
  armed: boolean;
  throttle: number;
  time: number;
  onGround: boolean;
}

/** Per-step propulsion and pack telemetry for the OSD and debug overlay. */
export interface FlightTelemetry {
  batteryVoltage: number;
  batteryOcv: number;
  batterySag: number;
  batteryCurrent: number;
  soc: number;
  motorOmega: number[];
  motorThrust: number[];
  motorOutputs: number[];
  mode: string;
  altitudeNed: number;
}

export interface SpawnPose {
  position: Vec3;
  /** Yaw about NED +Down, radians. 0 faces north, positive clockwise toward east. */
  yawRad: number;
}

export interface FlightModel {
  readonly id: string;
  /** World render↔ENU basis used when spawn yaw is converted into NED. */
  setRenderBasis?(basis: RenderBasis): void;
  init(aircraft: AircraftDefinition, spawn: SpawnPose): void;
  /**
   * Advance one fixed step. Must be a pure function of current state, inputs, dt,
   * aircraft params, and the collision queries for this step. No wall clock, no Math.random.
   */
  step(inputs: FlightInputs, dt: number, world: CollisionWorld): void;
  getState(): RigidBodyState;
  reset(spawn: SpawnPose): void;
  getTelemetry?(): FlightTelemetry;
  getCrashHint?(): string | null;
  setFlightMode?(mode: string): boolean;
  getFlightMode?(): string;
  supportedFlightModes?(): string[];
}

export function cloneState(state: RigidBodyState): RigidBodyState {
  return {
    position: { ...state.position },
    velocity: { ...state.velocity },
    orientation: { ...state.orientation },
    angularVelocity: { ...state.angularVelocity },
    armed: state.armed,
    throttle: state.throttle,
    time: state.time,
    onGround: state.onGround,
  };
}
