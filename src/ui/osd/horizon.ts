/** Project the world horizon into the FPV image from the camera pose and vertical FOV. */

export interface HorizonProjection {
  /** Clockwise screen angle of the horizon, degrees. Zero is level. */
  rollDeg: number;
  /** Horizon offset from the frame centre, pixels, positive down. */
  offsetPx: number;
}

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** Rotate a world vector by the inverse camera quaternion. Camera looks down -Z, +Y up. */
function worldToCamera(q: QuatLike, v: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  const ix = q.w * v.x - q.y * v.z + q.z * v.y;
  const iy = q.w * v.y - q.z * v.x + q.x * v.z;
  const iz = q.w * v.z - q.x * v.y + q.y * v.x;
  const iw = q.x * v.x + q.y * v.y + q.z * v.z;
  return {
    x: ix * q.w + iw * q.x + iy * q.z - iz * q.y,
    y: iy * q.w + iw * q.y + iz * q.x - ix * q.z,
    z: iz * q.w + iw * q.z + ix * q.y - iy * q.x,
  };
}

export function projectHorizon(
  cameraWorld: QuatLike,
  verticalFovDeg: number,
  width: number,
  height: number,
): HorizonProjection {
  const up = worldToCamera(cameraWorld, { x: 0, y: 1, z: 0 });
  const tanV = Math.tan((verticalFovDeg * Math.PI) / 360);
  const aspect = width / Math.max(height, 1);
  // Ray through NDC (nx, ny): (nx * tanV * aspect, ny * tanV, -1). Horizon when ray · up = 0.
  const uy = Math.abs(up.y) < 1e-5 ? (up.y < 0 ? -1e-5 : 1e-5) : up.y;
  const nyAt = (nx: number) => (up.z - nx * tanV * aspect * up.x) / (tanV * uy);
  const ny0 = nyAt(0);
  const ny1 = nyAt(0.25);
  const dx = 0.25 * (width / 2);
  const dy = -(ny1 - ny0) * (height / 2);
  return {
    rollDeg: (Math.atan2(dy, dx) * 180) / Math.PI,
    offsetPx: -ny0 * (height / 2),
  };
}
