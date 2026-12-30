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
import { v3, clamp, G, qrotate, qrotateInv, qToEuler, rad2deg } from "./math";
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
  // v1.3: 8.0 produced a tilt limit cycle up to 6.6 deg above the mode tilt limit (Mavic 4 Pro Sport).
  // 4.0 keeps the peak tilt within limit + 1 deg on all catalog GPS aircraft and modes.
  attitudeP: 4.0,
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
  private holdAlt: number | null = null;
  private holdSettled = false;
  gains: GpsGains;
  /** Aerodynamic drag force in world NED (N), from the previous physics step. */
  dragForceWorld: Vec3 = v3();

  constructor(public mass: number, gains?: Partial<GpsGains>) {
    this.gains = { ...DEFAULT_GPS_GAINS, ...gains };
  }

  reset(): void {
    this.velInt = v3();
    this.holdPos = null;
    this.holdAlt = null;
    this.holdSettled = false;
    this.dragForceWorld = v3();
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

    // vertical: throttle stick 0.5 centre; up (1) = climb
    const t = (sticks.throttle01 - 0.5) * 2; // -1..1
    const up = mode.maxAscentSpeedMps ?? 3;
    const dn = mode.maxDescentSpeedMps ?? 3;
    let vzDes: number; // NED z velocity, down positive
    if (Math.abs(t) < 0.02) {
      if (this.holdAlt === null) {
        this.holdAlt = pos.z;
        this.holdSettled = false;
      } else if (!this.holdSettled && Math.abs(vel.z) <= 0.12) {
        // Recapture once the climb or descent has stopped so the craft holds the
        // settled altitude instead of flying back to the pose where the stick centred.
        this.holdAlt = pos.z;
        this.holdSettled = true;
        this.velInt = v3(this.velInt.x, this.velInt.y, 0);
      }
      // pos.z is down: if pos.z > holdAlt (below), need climb => vz negative
      vzDes = clamp(g.positionP * (this.holdAlt - pos.z), -dn, up);
    } else {
      this.holdAlt = null;
      this.holdSettled = false;
      vzDes = t > 0 ? -t * up : -t * dn;
    }

    // velocity loop -> desired acceleration (world)
    const ex = vDes.x - vel.x, ey = vDes.y - vel.y, ez = vzDes - vel.z;
    const prevInt = this.velInt;
    this.velInt = v3(
      clamp(this.velInt.x + ex * dt, -VEL_INT_LIMIT, VEL_INT_LIMIT),
      clamp(this.velInt.y + ey * dt, -VEL_INT_LIMIT, VEL_INT_LIMIT),
      clamp(this.velInt.z + ez * dt, -VEL_INT_LIMIT, VEL_INT_LIMIT),
    );
    // v1.3.1: drag feedforward. The PI loop commands the net acceleration; thrust also cancels the
    // aerodynamic drag, so the 12 m/s^2 cap applies to the velocity-error term only.
    const dx = this.dragForceWorld.x / this.mass, dy = this.dragForceWorld.y / this.mass, dz = this.dragForceWorld.z / this.mass;
    const maxTilt = ((mode.maxTiltDeg ?? 35) * Math.PI) / 180;
    const az = clamp(g.velocityP * ez + g.velocityI * this.velInt.z, -g.maxVerticalAccelMps2, g.maxVerticalAccelMps2);
    const fz = az - G - dz;

    let ax = 0, ay = 0, fx = 0, fy = 0;
    for (let k = 0; k < 2; k++) {
      ax = g.velocityP * ex + g.velocityI * this.velInt.x;
      ay = g.velocityP * ey + g.velocityI * this.velInt.y;
      const ah = Math.hypot(ax, ay);
      if (ah > g.maxHorizontalAccelMps2) {
        ax *= g.maxHorizontalAccelMps2 / ah;
        ay *= g.maxHorizontalAccelMps2 / ah;
      }
      fx = ax - dx; fy = ay - dy;
      if (k === 0) {
        const fh = Math.hypot(fx, fy);
        const tiltSat = fh > Math.max(0, -fz) * Math.tan(maxTilt);
        if (tiltSat && (ex * fx + ey * fy) > 0) {
          this.velInt = v3(prevInt.x, prevInt.y, this.velInt.z);
        } else break;
      }
    }
    const fn = Math.hypot(fx, fy, fz);
    let zDes = v3(fx / fn, fy / fn, fz / fn);

    // tilt limit: angle between -zDes and world up (0,0,-1)
    const cosT = -zDes.z;
    const tilt = Math.acos(clamp(cosT, -1, 1));
    if (tilt > maxTilt) {
      const h = Math.hypot(zDes.x, zDes.y);
      const s = Math.sin(maxTilt) / (h || 1);
      zDes = v3(zDes.x * s, zDes.y * s, -Math.cos(maxTilt));
    }

    // collective thrust: vertical priority. Choose the thrust whose vertical component along the
    // current thrust axis equals the required vertical specific force, also when tilt-saturated.
    const zb = qrotate(q, v3(0, 0, -1)); // current thrust direction (world)
    const upNow = -zb.z;
    const proj = fz <= 0 ? -fz / Math.max(0.5, upNow) : fx * zb.x + fy * zb.y + fz * zb.z;
    const thrustN = Math.max(0, this.mass * proj);

    const yawMax = mode.maxYawRateDps ?? 100;
    return { zDesWorld: zDes, thrustN, yawRateDps: sticks.yaw * yawMax };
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
