import { headingDegToYawRad as geoHeadingDegToYawRad } from "../coords/geo";

/** NED yaw equals heading in radians: 0 = north, clockwise toward east. Heading 90 deg is yaw +π/2. */
export function headingDegToYawRad(headingDeg: number): number {
  return geoHeadingDegToYawRad(headingDeg);
}

export function headingToYawRad(headingDeg: number): number {
  return headingDegToYawRad(headingDeg);
}

export function tilesHeadingToYawRad(headingDeg: number): number {
  return headingDegToYawRad(headingDeg);
}

export function testFieldHeadingToYawRad(headingDeg: number): number {
  return headingDegToYawRad(headingDeg);
}
