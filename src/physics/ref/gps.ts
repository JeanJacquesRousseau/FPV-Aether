/**
 * GPS-stabilised modes (DJI-style Cine / Normal / Sport) and a cascaded controller.
 * Approximation: DJI flight controllers are proprietary; this is a generic cascade
 *   velocity -> desired acceleration -> desired attitude/thrust -> attitude -> rate -> rate PID.
 *
 * Sticks (normalised, pilot convention):
 *   pitch  +1 = forward, roll +1 = right, yaw +1 = nose right, throttle01 0.5 = hold altitude.
 * Horizontal stick -> velocity setpoint in heading frame, magnitude limited by mode cap.
 * Throttle stick -> vertical speed setpoint, limited by ascent/descent caps.
 * Sticks centred -> velocity setpoint 0, then position hold (captured when braking ends).
 */
import { v3, clamp, G, qrotate, qrotateInv, qToEuler, qFromEuler, qnormalize, rad2deg } from "./math";
import type { Vec3, Quat } from "./math";
import type { ModeLimits } from "./aircraft-params.schema";

export interface GpsGains {
  velocityP: number;
  velocityI: number;
  attitudeP: number;
  maxHorizontalAccelMps2: number;
  maxVerticalAccelMps2: number;
  positionP: number;
}

/** Velocity-integrator clamp (m). Must satisfy velocityI x limit >= drag acceleration at the highest mode speed (DJI FPV sport: ~22 m/s^2). */
export const VEL_INT_LIMIT = 40;
export const DEFAULT_GPS_GAINS: GpsGains = {
  velocityP: 2.5,
  velocityI: 0.8,
  attitudeP: 8.0,
  maxHorizontalAccelMps2: 12,
  maxVerticalAccelMps2: 8,
  positionP: 1.0,
};

export interface GpsOutput {
  /** Desired thrust direction in world NED (unit vector, pointing "up" i.e. negative z when level). */
  zDesWorld: Vec3;
  /** Collective thrust, N. */
  thrustN: number;
  yawRateDps: number;
}

export class GpsController {
  private velInt = v3();
  private holdPos: Vec3 | null = null;
  gains: GpsGains;

  constructor(public mass: number, gains?: Partial<GpsGains>) {
    this.gains = { ...DEFAULT_GPS_GAINS, ...gains };
  }

  reset(): void {
    this.velInt = v3();
    this.holdPos = null;
  }

  update(
    sticks: { pitch: number; roll: number; yaw: number; throttle01: number },
    mode: ModeLimits,
    pos: Vec3,
    vel: Vec3,
    q: Quat,
    dt: number,
  ): GpsOutput {
    const g = this.gains;
    const yaw = qToEuler(q).yaw;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const vhMax = mode.maxHorizontalSpeedMps ?? 10;

    // stick vector with circular limit
    let sp = sticks.pitch, sr = sticks.roll;
    const mag = Math.hypot(sp, sr);
    if (mag > 1) { sp /= mag; sr /= mag; }
    const centred = Math.hypot(sp, sr) < 1e-3;

    // heading-frame velocity setpoint -> world NED
    let vDes = v3(
      (sp * cy - sr * sy) * vhMax,
      (sp * sy + sr * cy) * vhMax,
      0,
    );

    if (centred) {
      if (this.holdPos === null && Math.hypot(vel.x, vel.y) < 0.3) {
        this.holdPos = v3(pos.x, pos.y, 0);
      }
      if (this.holdPos) {
        vDes = v3(
          clamp(g.positionP * (this.holdPos.x - pos.x), -vhMax, vhMax),
          clamp(g.positionP * (this.holdPos.y - pos.y), -vhMax, vhMax),
          0,
        );
      }
    } else {
      this.holdPos = null;
    }

    // vertical: throttle stick 0.5 centre commands zero vertical speed.
    // A PI loop on vertical velocity, with hover-thrust feedforward, keeps the stop critically damped.
    const t = (sticks.throttle01 - 0.5) * 2; // -1..1
    const up = mode.maxAscentSpeedMps ?? 3;
    const dn = mode.maxDescentSpeedMps ?? 3;
    const vzDes = Math.abs(t) < 0.02 ? 0 : t > 0 ? -t * up : -t * dn;
    // velocity loop -> desired acceleration (world)
    const ex = vDes.x - vel.x, ey = vDes.y - vel.y, ez = vzDes - vel.z;
    const nextIntZ = clamp(this.velInt.z + ez * dt, -VEL_INT_LIMIT, VEL_INT_LIMIT);
    this.velInt = v3(
      clamp(this.velInt.x + ex * dt, -VEL_INT_LIMIT, VEL_INT_LIMIT),
      clamp(this.velInt.y + ey * dt, -VEL_INT_LIMIT, VEL_INT_LIMIT),
      nextIntZ,
    );
    let ax = g.velocityP * ex + g.velocityI * this.velInt.x;
    let ay = g.velocityP * ey + g.velocityI * this.velInt.y;
    const ah = Math.hypot(ax, ay);
    if (ah > g.maxHorizontalAccelMps2) {
      ax *= g.maxHorizontalAccelMps2 / ah;
      ay *= g.maxHorizontalAccelMps2 / ah;
    }
    // Critically damped vertical PI. Kp = 2*zeta*wn, Ki = wn^2 with zeta = 1, wn = 4.
    const verticalP = 8;
    const verticalI = 16;
    const azUnclamped = verticalP * ez + verticalI * this.velInt.z;
    const az = clamp(azUnclamped, -g.maxVerticalAccelMps2, g.maxVerticalAccelMps2);
    if (az !== azUnclamped && Math.sign(ez) === Math.sign(azUnclamped)) {
      this.velInt = v3(this.velInt.x, this.velInt.y, this.velInt.z - ez * dt);
    }

    // desired specific force (world): a_des - g_world
    const fx = ax, fy = ay, fz = az - G;
    const fn = Math.hypot(fx, fy, fz);
    let zDes = v3(fx / fn, fy / fn, fz / fn);

    // tilt limit: angle between -zDes and world up (0,0,-1)
    const maxTilt = ((mode.maxTiltDeg ?? 35) * Math.PI) / 180;
    const cosT = -zDes.z;
    const tilt = Math.acos(clamp(cosT, -1, 1));
    if (tilt > maxTilt) {
      const h = Math.hypot(zDes.x, zDes.y);
      const s = Math.sin(maxTilt) / (h || 1);
      zDes = v3(zDes.x * s, zDes.y * s, -Math.cos(maxTilt));
    }

    // collective thrust: project required force onto current thrust axis
    const zb = qrotate(q, v3(0, 0, -1)); // current thrust direction (world)
    const proj = fx * zb.x + fy * zb.y + fz * zb.z;
    // Hover feedforward is already in fz = az - G. Keep a little collective while the
    // pilot is asking for thrust so a grounded craft is not given a zero command.
    const hoverN = this.mass * G;
    const commanded = this.mass * proj;
    const thrustN = sticks.throttle01 > 0.05 ? Math.max(commanded, hoverN * 0.2) : Math.max(0, commanded);

    const yawMax = mode.maxYawRateDps ?? 100;
    return { zDesWorld: zDes, thrustN, yawRateDps: sticks.yaw * yawMax };
  }

  /**
   * Hard envelope for Normal and Sport. The velocity loop can overshoot the
   * setpoint, so the flown speed and tilt are clamped to the DJI spec after integration.
   */
  clampEnvelope(vel: Vec3, q: Quat, mode: ModeLimits): { vel: Vec3; q: Quat } {
    const vhMax = mode.maxHorizontalSpeedMps ?? 10;
    const upMax = mode.maxAscentSpeedMps ?? 3;
    const downMax = mode.maxDescentSpeedMps ?? 3;
    const horiz = Math.hypot(vel.x, vel.y);
    let next = vel;
    if (horiz > vhMax && horiz > 1e-9) {
      const scale = vhMax / horiz;
      next = v3(vel.x * scale, vel.y * scale, vel.z);
    }
    const up = -next.z;
    if (up > upMax) next = v3(next.x, next.y, -upMax);
    else if (-up > downMax) next = v3(next.x, next.y, downMax);

    const maxTiltDeg = mode.maxTiltDeg ?? 35;
    const euler = qToEuler(q);
    const tiltDeg = Math.hypot(rad2deg(euler.roll), rad2deg(euler.pitch));
    if (tiltDeg <= maxTiltDeg + 1e-6) return { vel: next, q };
    const scale = maxTiltDeg / tiltDeg;
    return {
      vel: next,
      q: qnormalize(qFromEuler(euler.roll * scale, euler.pitch * scale, euler.yaw)),
    };
  }

  /**
   * Attitude loop: convert desired thrust direction into body rate setpoints (Betaflight axis signs:
   * roll + = right side down, pitch + = nose down, yaw + = nose right), deg/s.
   */
  attitudeToRates(zDesWorld: Vec3, q: Quat, yawRateDps: number): [number, number, number] {
    const zd = qrotateInv(q, zDesWorld); // desired thrust dir in body frame
    // body thrust axis is (0,0,-1). Small-angle: rotation needed.
    // Error vector = current_thrust_body x desired_thrust_body
    const cur = v3(0, 0, -1);
    const e = v3(
      cur.y * zd.z - cur.z * zd.y,
      cur.z * zd.x - cur.x * zd.z,
      cur.x * zd.y - cur.y * zd.x,
    );
    // e is the rotation axis * sin(angle) that rotates cur onto zd.
    const kp = this.gains.attitudeP;
    const rollRateFrd = kp * e.x;   // rad/s about body x
    const pitchRateFrd = kp * e.y;  // rad/s about body y (FRD + = nose up)
    return [rad2deg(rollRateFrd), rad2deg(-pitchRateFrd), yawRateDps];
  }
}
