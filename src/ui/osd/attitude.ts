import type { Quat } from "../../physics/types";
import { qToEuler, rad2deg } from "../../physics/ref/math";

export interface AttitudeDeg {
  /** Nose-up positive, matching the physics Euler convention. DJI pitch readouts use the same sign. */
  pitchDeg: number;
  /** Right-wing-down positive. */
  rollDeg: number;
  yawRad: number;
}

export function attitudeFromQuat(q: Quat): AttitudeDeg {
  const euler = qToEuler(q);
  return {
    pitchDeg: rad2deg(euler.pitch),
    rollDeg: rad2deg(euler.roll),
    yawRad: euler.yaw,
  };
}
