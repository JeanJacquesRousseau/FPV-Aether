import type { Vec3 } from "../physics/types";
import { RELEASE_PROFILE } from "./profile";

export interface FlightBoundsResult {
  position: Vec3;
  velocity: Vec3;
  clamped: boolean;
  warning: string | null;
}

const BOUNDS = RELEASE_PROFILE.bounds.playable;

/** Soft warning inside the margin; hard hold-and-slide at the playable box and ceiling. */
export function applyFlightBounds(position: Vec3, velocity: Vec3): FlightBoundsResult {
  let x = position.x;
  let y = position.y;
  let z = position.z;
  let vx = velocity.x;
  let vy = velocity.y;
  let vz = velocity.z;
  let clamped = false;

  if (x < BOUNDS.minNorth) {
    x = BOUNDS.minNorth;
    if (vx < 0) vx = 0;
    clamped = true;
  } else if (x > BOUNDS.maxNorth) {
    x = BOUNDS.maxNorth;
    if (vx > 0) vx = 0;
    clamped = true;
  }

  if (y < BOUNDS.minEast) {
    y = BOUNDS.minEast;
    if (vy < 0) vy = 0;
    clamped = true;
  } else if (y > BOUNDS.maxEast) {
    y = BOUNDS.maxEast;
    if (vy > 0) vy = 0;
    clamped = true;
  }

  const altitudeM = -z;
  if (altitudeM > BOUNDS.ceilingM) {
    z = -BOUNDS.ceilingM;
    if (vz < 0) vz = 0;
    clamped = true;
  }

  let warning: string | null = null;
  if (clamped) {
    warning = "Map boundary";
  } else if (
    x - BOUNDS.minNorth < BOUNDS.softMarginM ||
    BOUNDS.maxNorth - x < BOUNDS.softMarginM ||
    y - BOUNDS.minEast < BOUNDS.softMarginM ||
    BOUNDS.maxEast - y < BOUNDS.softMarginM
  ) {
    warning = "Leaving the Malecón area";
  } else if (BOUNDS.ceilingM - altitudeM < BOUNDS.softCeilingMarginM) {
    warning = "Approaching the ceiling";
  }

  return {
    position: { x, y, z },
    velocity: { x: vx, y: vy, z: vz },
    clamped,
    warning,
  };
}
