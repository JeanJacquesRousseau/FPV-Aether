/**
 * Spawn yaw is NED/FRD: 0 faces north, positive clockwise toward east.
 * Heading 90 deg (east) is yaw +π/2.
 */
export function headingDegToYawRad(headingDeg: number): number {
  return (headingDeg * Math.PI) / 180;
}

export function tilesHeadingToYawRad(headingDeg: number): number {
  return headingDegToYawRad(headingDeg);
}

export function testFieldHeadingToYawRad(headingDeg: number): number {
  return headingDegToYawRad(headingDeg);
}
