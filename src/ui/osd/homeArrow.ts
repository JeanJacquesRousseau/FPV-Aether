import type { Vec3 } from "../../physics/types";

const RAD2DEG = 180 / Math.PI;

/** Wrap degrees into [0, 360). */
export function wrap360(deg: number): number {
  const wrapped = deg % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/** Wrap degrees into (-180, 180]. */
export function wrap180(deg: number): number {
  const wrapped = wrap360(deg + 180) - 180;
  return wrapped === -180 ? 180 : wrapped;
}

/**
 * Bearing from the aircraft to home in NED.
 * Yaw and heading are clockwise from north: 0 = north, 90 = east.
 */
export function homeBearingDeg(position: Vec3, home: Vec3): number {
  const north = home.x - position.x;
  const east = home.y - position.y;
  if (Math.hypot(north, east) < 1e-6) return 0;
  return wrap360(Math.atan2(east, north) * RAD2DEG);
}

/**
 * Relative home arrow angle in degrees.
 * 0 = home ahead, +90 = home to the right, ±180 = home behind.
 */
export function homeArrowDeg(yawRad: number, position: Vec3, home: Vec3): number {
  if (horizontalDistanceM(position, home) < 1e-6) return 0;
  const yawDeg = yawRad * RAD2DEG;
  return wrap180(homeBearingDeg(position, home) - yawDeg);
}

export function horizontalDistanceM(position: Vec3, home: Vec3): number {
  return Math.hypot(home.x - position.x, home.y - position.y);
}

export function heightAboveHomeM(position: Vec3, home: Vec3): number {
  return home.z - position.z;
}
