import { headingDegToYawRad } from "../coords/geo";

/** NED yaw equals heading in radians: 0 = north, clockwise toward east. */
export function headingToYawRad(headingDeg: number): number {
  return headingDegToYawRad(headingDeg);
}

/**
 * Tiles worlds are reoriented so +X is west, +Y is up, +Z is north.
 * Heading 0 deg is north, clockwise, matching aviation.
 * Test-field yaw 0 faces -Z; tiles yaw is converted so the nose follows heading.
 */
export function tilesHeadingToYawRad(headingDeg: number): number {
  const heading = (headingDeg * Math.PI) / 180;
  return Math.PI - heading;
}

export function testFieldHeadingToYawRad(headingDeg: number): number {
  return (-headingDeg * Math.PI) / 180;
}
