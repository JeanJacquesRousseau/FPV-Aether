/**
 * Minimal vec3 / quaternion math. No dependencies, no allocation in hot paths
 * where callers reuse outputs.
 *
 * Frames: world NED (x North, y East, z Down), body FRD (x forward, y right, z down).
 * Quaternion q = [w, x, y, z], Hamilton convention, rotates BODY vectors into the WORLD frame:
 *   v_world = q ⊗ [0, v_body] ⊗ q*
 */
export interface Vec3 { x: number; y: number; z: number }
export interface Quat { w: number; x: number; y: number; z: number }

export const G = 9.80665;
export const RHO_AIR = 1.225;

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const vadd = (a: Vec3, b: Vec3): Vec3 => v3(a.x + b.x, a.y + b.y, a.z + b.z);
export const vsub = (a: Vec3, b: Vec3): Vec3 => v3(a.x - b.x, a.y - b.y, a.z - b.z);
export const vscale = (a: Vec3, s: number): Vec3 => v3(a.x * s, a.y * s, a.z * s);
export const vdot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const vcross = (a: Vec3, b: Vec3): Vec3 =>
  v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const vnorm = (a: Vec3): number => Math.sqrt(vdot(a, a));

export const qIdentity = (): Quat => ({ w: 1, x: 0, y: 0, z: 0 });

export function qmul(a: Quat, b: Quat): Quat {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

export function qnorm(q: Quat): number {
  return Math.sqrt(q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z);
}

export function qnormalize(q: Quat): Quat {
  const n = qnorm(q);
  if (n === 0) return qIdentity();
  return { w: q.w / n, x: q.x / n, y: q.y / n, z: q.z / n };
}

export function qconj(q: Quat): Quat {
  return { w: q.w, x: -q.x, y: -q.y, z: -q.z };
}

/** Rotate a body-frame vector into the world frame. */
export function qrotate(q: Quat, v: Vec3): Vec3 {
  // v' = v + 2w (u × v) + 2 u × (u × v), u = vector part
  const ux = q.x, uy = q.y, uz = q.z;
  const tx = 2 * (uy * v.z - uz * v.y);
  const ty = 2 * (uz * v.x - ux * v.z);
  const tz = 2 * (ux * v.y - uy * v.x);
  return v3(
    v.x + q.w * tx + (uy * tz - uz * ty),
    v.y + q.w * ty + (uz * tx - ux * tz),
    v.z + q.w * tz + (ux * ty - uy * tx),
  );
}

/** Rotate a world-frame vector into the body frame. */
export function qrotateInv(q: Quat, v: Vec3): Vec3 {
  return qrotate(qconj(q), v);
}

/** Quaternion kinematics: q_dot = 1/2 q ⊗ [0, omega_body]. */
export function qderivative(q: Quat, omega: Vec3): Quat {
  return qmul(q, { w: 0, x: omega.x, y: omega.y, z: omega.z });
}

/** ZYX (yaw-pitch-roll) Euler angles from body->world quaternion, radians. */
export function qToEuler(q: Quat): { roll: number; pitch: number; yaw: number } {
  const { w, x, y, z } = q;
  const roll = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
  const s = Math.max(-1, Math.min(1, 2 * (w * y - z * x)));
  const pitch = Math.asin(s);
  const yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
  return { roll, pitch, yaw };
}

export function qFromEuler(roll: number, pitch: number, yaw: number): Quat {
  const cr = Math.cos(roll / 2), sr = Math.sin(roll / 2);
  const cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2);
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2);
  return {
    w: cr * cp * cy + sr * sp * sy,
    x: sr * cp * cy - cr * sp * sy,
    y: cr * sp * cy + sr * cp * sy,
    z: cr * cp * sy - sr * sp * cy,
  };
}

export const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
export const deg2rad = (d: number): number => (d * Math.PI) / 180;
export const rad2deg = (r: number): number => (r * 180) / Math.PI;

/** Betaflight pt1FilterGain: k = w/(w+1), w = 2*pi*fc*dT (src/main/common/filter.c). */
export function pt1Gain(cutoffHz: number, dt: number): number {
  const omega = 2 * Math.PI * cutoffHz * dt;
  return omega / (omega + 1);
}

export class Pt1 {
  private k: number;
  private state = 0;
  constructor(cutoffHz: number, dt: number) {
    this.k = cutoffHz > 0 ? pt1Gain(cutoffHz, dt) : 1;
  }
  reset(v = 0): void { this.state = v; }
  apply(x: number): number {
    this.state = this.state + this.k * (x - this.state);
    return this.state;
  }
}
