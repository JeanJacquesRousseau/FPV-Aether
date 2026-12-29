import { headingDegToYawRad } from "../coords/geo";

/** NED yaw equals heading in radians: 0 = north, clockwise toward east. */
export function headingToYawRad(headingDeg: number): number {
  return headingDegToYawRad(headingDeg);
}
