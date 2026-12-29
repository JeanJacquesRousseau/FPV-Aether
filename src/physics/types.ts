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
  surface?: SurfaceKind;
}

export type GroundSample =
  | {
      loaded: true;
      down: number;
      surface: SurfaceKind;
      water: boolean;
    }
  | { loaded: false; down: null; surface: null; water: false };

/** World queries used by the flight model. All coordinates are local NED. */
export interface CollisionWorld {
  /** Highest ground or roof surface as NED Down; null if collision data is not loaded. */
  getGroundDown(north: number, east: number): number | null;
  /** Ground down-coordinate at the given north/east position, meters. */
  getGroundHeight(north: number, east: number): number;
  sampleGround?(north: number, east: number): GroundSample;
  queryCollision(
    origin: Vec3,
    direction: Vec3,
    maxDistance: number,
  ): CollisionHit | null;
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

export interface SpawnPose {
  position: Vec3;
  /** Yaw about NED +Down, radians. 0 faces north. */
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
