/** Plain numeric vectors. Physics code stays free of Three.js so it can run in unit tests. */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const GRAVITY = 9.80665;

export function vec3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}

export function cloneVec3(v: Vec3): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function length(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

export function normalize(v: Vec3): Vec3 {
  const len = length(v);
  if (len < 1e-12) return { x: 0, y: 0, z: 0 };
  return scale(v, 1 / len);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function quatIdentity(): Quat {
  return { x: 0, y: 0, z: 0, w: 1 };
}

export function cloneQuat(q: Quat): Quat {
  return { x: q.x, y: q.y, z: q.z, w: q.w };
}

export function quatNormalize(q: Quat): Quat {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len < 1e-12) return quatIdentity();
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

export function quatMultiply(a: Quat, b: Quat): Quat {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

/** Rotate a vector by a unit quaternion. */
export function quatRotate(q: Quat, v: Vec3): Vec3 {
  const qv = { x: q.x, y: q.y, z: q.z };
  const uv = {
    x: qv.y * v.z - qv.z * v.y,
    y: qv.z * v.x - qv.x * v.z,
    z: qv.x * v.y - qv.y * v.x,
  };
  const uuv = {
    x: qv.y * uv.z - qv.z * uv.y,
    y: qv.z * uv.x - qv.x * uv.z,
    z: qv.x * uv.y - qv.y * uv.x,
  };
  return {
    x: v.x + 2 * (q.w * uv.x + uuv.x),
    y: v.y + 2 * (q.w * uv.y + uuv.y),
    z: v.z + 2 * (q.w * uv.z + uuv.z),
  };
}

/**
 * Integrate body angular velocity into orientation.
 * omega is rad/s in body axes. Semi-implicit, then renormalize.
 */
export function integrateOrientation(q: Quat, omega: Vec3, dt: number): Quat {
  const halfDt = 0.5 * dt;
  const dq: Quat = {
    w: 0,
    x: omega.x,
    y: omega.y,
    z: omega.z,
  };
  const spin = quatMultiply(q, dq);
  return quatNormalize({
    w: q.w + spin.w * halfDt,
    x: q.x + spin.x * halfDt,
    y: q.y + spin.y * halfDt,
    z: q.z + spin.z * halfDt,
  });
}

/** Yaw about NED +Down, 0 = facing north, positive toward east. w = cos(yaw/2), z = sin(yaw/2). */
export function quatFromYaw(yawRad: number): Quat {
  const half = yawRad * 0.5;
  return { x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) };
}

/** Body FRD forward axis rotated into NED by a heading-only yaw. */
export function forwardFromYaw(yawRad: number): Vec3 {
  return { x: Math.cos(yawRad), y: Math.sin(yawRad), z: 0 };
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
  };
}

export function slerp(a: Quat, b: Quat, t: number): Quat {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let cos = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (cos < 0) {
    cos = -cos;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (cos > 0.9995) {
    return quatNormalize({
      x: lerp(a.x, bx, t),
      y: lerp(a.y, by, t),
      z: lerp(a.z, bz, t),
      w: lerp(a.w, bw, t),
    });
  }
  const theta = Math.acos(clamp(cos, -1, 1));
  const sin = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sin;
  const wb = Math.sin(t * theta) / sin;
  return {
    x: a.x * wa + bx * wb,
    y: a.y * wa + by * wb,
    z: a.z * wa + bz * wb,
    w: a.w * wa + bw * wb,
  };
}
