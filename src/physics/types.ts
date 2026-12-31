import type { AircraftDefinition } from "../data/aircraftCatalog";
import type { RenderBasis } from "./frames";
import type { Environment } from "./ref/environment";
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

/** Contact material mapped from OSM tags, water, and landmark surfaces. */
export type SurfaceMaterial = "grass" | "asphalt" | "concrete" | "wood" | "snow" | "sand" | "rock" | "building" | "landmark" | "water";

export interface NativeSweepHit {
  hit: boolean;
  /** Fraction of the motion, 0..1. */
  toi: number;
  point: Vec3;
  normal: Vec3;
  material?: string | null;
  surface?: SurfaceKind;
  startedInside?: boolean;
  /** Penetration depth when startedInside, metres. */
  depth?: number;
}

export interface CollisionHit {
  point: Vec3;
  normal: Vec3;
  distance: number;
  /** Present once a world tags hits. PR #3 uses `water` for sea and inland water. */
  surface?: SurfaceKind;
  material?: SurfaceMaterial;
}

export interface SweepCollisionHit {
  hit: boolean;
  /** Time of impact along the sweep, 0 at `from` and 1 at `to`. */
  toi: number;
  point: Vec3;
  normal: Vec3;
  material: SurfaceMaterial;
  startedInside: boolean;
}

export type GroundSample =
  | {
      loaded: true;
      down: number;
      surface: SurfaceKind;
      water: boolean;
      material?: SurfaceMaterial;
    }
  | { loaded: false; down: null; surface: null; water: false };

/** World queries used by the flight model. All coordinates are local NED. */
export interface CollisionWorld {
  /** Highest ground or roof surface as NED Down; null if collision data is not loaded. */
  getGroundDown?(north: number, east: number): number | null;
  /** Physics-branch alias: NED Down of the ground, meters. */
  getGroundHeight?(north: number, east: number): number;
  sampleGround?(north: number, east: number): GroundSample | { water?: boolean; surface?: string | null };
  queryCollision(
    origin: Vec3,
    direction: Vec3,
    maxDistance: number,
  ): CollisionHit | null;
  /**
   * Optional sphere sweep in NED. Physics uses this when the world provides it.
   * A miss may return null or `{ hit: false, toi: 1 }`.
   */
  sweepCollision?(
    from: Vec3,
    to: Vec3,
    radius: number,
  ): CollisionHit | NativeSweepHit | SweepCollisionHit | null;
  /**
   * Optional water-surface altitude in meters, up-positive.
   */
  waterLevelAt?(north: number, east: number): number | null;
}

/** Resolve the NED Down ground coordinate from either worlds or physics query names. */
export function groundDownAt(world: CollisionWorld, north: number, east: number): number | null {
  if (typeof world.getGroundDown === "function") {
    return world.getGroundDown(north, east);
  }
  if (typeof world.getGroundHeight === "function") {
    return world.getGroundHeight(north, east);
  }
  return null;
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
  return copyState(emptyState(), state);
}

export function emptyState(): RigidBodyState {
  return {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    orientation: { w: 1, x: 0, y: 0, z: 0 },
    angularVelocity: { x: 0, y: 0, z: 0 },
    armed: false,
    throttle: 0,
    time: 0,
    onGround: true,
  };
}

/** Copy into an existing state so the fixed-step loop does not allocate every millisecond. */
export function copyState(target: RigidBodyState, state: RigidBodyState): RigidBodyState {
  target.position.x = state.position.x;
  target.position.y = state.position.y;
  target.position.z = state.position.z;
  target.velocity.x = state.velocity.x;
  target.velocity.y = state.velocity.y;
  target.velocity.z = state.velocity.z;
  target.orientation.w = state.orientation.w;
  target.orientation.x = state.orientation.x;
  target.orientation.y = state.orientation.y;
  target.orientation.z = state.orientation.z;
  target.angularVelocity.x = state.angularVelocity.x;
  target.angularVelocity.y = state.angularVelocity.y;
  target.angularVelocity.z = state.angularVelocity.z;
  target.armed = state.armed;
  target.throttle = state.throttle;
  target.time = state.time;
  target.onGround = state.onGround;
  return target;
}
