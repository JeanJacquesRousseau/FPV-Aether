/**
 * Tiles worlds are reoriented so +X is west, +Y is up, +Z is north.
 * Heading 0 deg is north, clockwise, matching aviation.
 * Test-field yaw 0 faces -Z; tiles yaw is converted so the nose follows heading.
 */
export function tilesHeadingToYawRad(headingDeg: number): number {
  const heading = (headingDeg * Math.PI) / 180;
  // Nose forward in body frame is -Z. After yaw, forward = (-sin(yaw), 0, -cos(yaw)).
  // North is +Z, so heading 0 should face +Z: forward.z = 1 => -cos(yaw) = 1 => yaw = PI.
  // East is -X. heading 90 faces -X: -sin(yaw) = -1 => yaw = PI/2.
  // yaw = PI - heading
  return Math.PI - heading;
}

export function testFieldHeadingToYawRad(headingDeg: number): number {
  // Test field: heading 0 faces -Z (north in the local practice frame).
  return (-headingDeg * Math.PI) / 180;
}
