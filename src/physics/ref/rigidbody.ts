/**
 * 6DOF rigid body, world NED / body FRD.
 *  Translation (world): m * v_dot = R_bw * F_body + m * g_world,  g_world = (0,0,+g)
 *  Rotation (body):     I * omega_dot = tau - omega x (I omega)
 *  Kinematics:          p_dot = v,  q_dot = 1/2 q ⊗ [0, omega]
 * Integration: semi-implicit (symplectic) Euler: velocities first, then pose. Quaternion renormalised each step.
 */
import { v3, G, qderivative, qnormalize, qIdentity } from "./math";
import type { Vec3, Quat } from "./math";

export interface Inertia { ixx: number; iyy: number; izz: number }

export interface RigidBodyState {
  p: Vec3;     // world position, m (z down; altitude = -z)
  v: Vec3;     // world velocity, m/s
  q: Quat;     // body -> world
  w: Vec3;     // body angular velocity, rad/s
}

export class RigidBody {
  s: RigidBodyState;

  constructor(public mass: number, public inertia: Inertia, altitude = 50) {
    this.s = { p: v3(0, 0, -altitude), v: v3(), q: qIdentity(), w: v3() };
  }

  reset(altitude = 50): void {
    this.s = { p: v3(0, 0, -altitude), v: v3(), q: qIdentity(), w: v3() };
  }

  /** forceWorld in N, torqueBody in N·m. */
  step(forceWorld: Vec3, torqueBody: Vec3, dt: number): void {
    const { s } = this;
    // translation
    const ax = forceWorld.x / this.mass;
    const ay = forceWorld.y / this.mass;
    const az = forceWorld.z / this.mass + G;
    s.v = v3(s.v.x + ax * dt, s.v.y + ay * dt, s.v.z + az * dt);
    s.p = v3(s.p.x + s.v.x * dt, s.p.y + s.v.y * dt, s.p.z + s.v.z * dt);

    // rotation (diagonal inertia)
    const I = this.inertia;
    const { x: wx, y: wy, z: wz } = s.w;
    const gx = wy * (I.izz * wz) - wz * (I.iyy * wy);
    const gy = wz * (I.ixx * wx) - wx * (I.izz * wz);
    const gz = wx * (I.iyy * wy) - wy * (I.ixx * wx);
    const dwx = (torqueBody.x - gx) / I.ixx;
    const dwy = (torqueBody.y - gy) / I.iyy;
    const dwz = (torqueBody.z - gz) / I.izz;
    s.w = v3(wx + dwx * dt, wy + dwy * dt, wz + dwz * dt);

    const qd = qderivative(s.q, s.w);
    s.q = qnormalize({
      w: s.q.w + 0.5 * qd.w * dt,
      x: s.q.x + 0.5 * qd.x * dt,
      y: s.q.y + 0.5 * qd.y * dt,
      z: s.q.z + 0.5 * qd.z * dt,
    });
  }
}
