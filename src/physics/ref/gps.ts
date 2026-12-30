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

/** Optional catalog overrides for the vertical setpoint shaper. Engineering estimates, not published DJI values. */
export interface GpsVerticalParams {
  /** m/s². A number applies to every GPS mode. Defaults: cine 7.5, normal 7.5, sport 8.0. */
  verticalDecelMaxMps2?: number | { cine?: number; normal?: number; sport?: number };
  /** m/s³. Default 35. */
  verticalJerkMaxMps3?: number;
  /** Dimensionless. Centring jerk = max(verticalJerkMaxMps3, factor × aMax² / |v0|).
   *  0 disables adaptive braking jerk. Default 4.2 on DJI FPV, 0 on other aircraft. */
  verticalBrakeJerkFactor?: number;
}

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
  gains: GpsGains;
  /** Aerodynamic drag force in world NED (N), from the previous physics step. */
  dragForceWorld: Vec3 = v3();
  /** Enable the v1.3.3 vertical setpoint shaper and vertical anti-windup. */
  verticalShaping = false;
  verticalParams: GpsVerticalParams = {};
  /** Maximum actual collective thrust available now, N (set by Simulator). */
  maxThrustN = Infinity;
  private vRef: number | null = null;
  private aRef = 0;
  private verticalBraking = false;
  private brakeDirection = 0;
  /** Motor time constants for lead compensation of the shaped acceleration. */
  motorTauUpS = 0;
  motorTauDownS = 0;
  private brakeTime = 0;
  private brakeInitialSpeed = Infinity;
  /** Default adaptive braking factor when control.gps does not specify one. */
  defaultVerticalBrakeJerkFactor = 0;
  /** New centring behaviour. Simulator enables it only for DJI FPV or an explicit positive override. */
  centreBrakingEnabled = true;
  private shapeEnding = false;
  private shapeTarget = NaN;

  constructor(public mass: number, gains?: Partial<GpsGains>) {
    this.gains = { ...DEFAULT_GPS_GAINS, ...gains };
  }

  reset(): void {
    this.velInt = v3();
    this.holdPos = null;
    this.holdAlt = null;
    this.dragForceWorld = v3();
    this.resetVerticalShaper();
  }

  /** Reinitialize the vertical shaper from the measured velocity on the next GPS update. */
  resetVerticalShaper(): void {
    this.vRef = null;
    this.aRef = 0;
    this.verticalBraking = false;
    this.brakeDirection = 0;
    this.brakeTime = 0;
    this.brakeInitialSpeed = Infinity;
    this.shapeEnding = false;
    this.shapeTarget = NaN;
  }

  /** Start vertical control from the current state when the pilot arms. Does not change arming or crash state. */
  resetVerticalOnArm(): void {
    this.resetVerticalShaper();
    this.holdAlt = null;
    this.velInt = v3(this.velInt.x, this.velInt.y, 0);
  }

  /** Jerk-limited velocity reference. Acceleration toward a new pilot command uses the same limit. */
  private shapeVertical(target: number, aMax: number, jerk: number, dt: number): void {
    const v = this.vRef ?? target;
    const a = this.aRef;
    const e = target - v;
    const jt = jerk * dt;
    if (target !== this.shapeTarget) {
      this.shapeTarget = target;
      this.shapeEnding = false;
    }
    if (Math.abs(e) < 1e-10 && Math.abs(a) < 1e-10) {
      this.shapeEnding = false;
      return;
    }
    const sg = Math.sign(e);
    let desired = sg * aMax;
    // Start removing acceleration while the remaining velocity error equals a^2 / (2 * jerk).
    if (!this.shapeEnding && a * sg > 0) {
      if (Math.abs(e) <= a * a / (2 * jerk) + 1e-12) this.shapeEnding = true;
    }
    if (!this.shapeEnding && Math.abs(a) < 1e-10 && Math.abs(e) <= jt * dt / 2 + 1e-12) {
      this.vRef = target;
      this.aRef = 0;
      return;
    }
    if (this.shapeEnding) desired = 0;

    let nextA = a + clamp(desired - a, -jt, jt);
    if (Math.abs(nextA) < 1e-10) nextA = 0;
    let nextV = v + 0.5 * (a + nextA) * dt;
    if (this.shapeEnding && nextA === 0) {
      // Numerical residual only; the latched ramp ends at the requested velocity.
      if (Math.abs(target - nextV) <= Math.max(0.005, 2 * jt * dt)) nextV = target;
      this.shapeEnding = false;
    }
    this.vRef = nextV;
    this.aRef = nextA;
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
    const thr01 = this.verticalShaping ? clamp(sticks.throttle01, 0, 1) : sticks.throttle01;
    const t = (thr01 - 0.5) * 2; // -1..1
    const up = mode.maxAscentSpeedMps ?? 3;
    const dn = mode.maxDescentSpeedMps ?? 3;
    let vzDes: number; // NED z velocity, down positive
    if (Math.abs(t) < 0.02) {
      if (this.verticalShaping) {
        if (this.vRef === null) this.vRef = vel.z;
        if (this.holdAlt === null && !this.verticalBraking && Math.abs(this.vRef) < 0.2 && Math.abs(vel.z) < 0.3) {
          this.holdAlt = pos.z;
          this.vRef = 0;
          this.aRef = 0;
        } else if (this.holdAlt === null) {
          if (!this.verticalBraking) {
            this.verticalBraking = true;
            this.brakeDirection = Math.sign(Math.abs(this.vRef) > 1e-6 ? this.vRef : vel.z);
            this.brakeTime = 0;
            this.brakeInitialSpeed = Infinity;
          }
          this.brakeTime += dt;
          // Capture the altitude where the aircraft actually comes to rest.
          const crossed = this.brakeDirection !== 0 && vel.z * this.brakeDirection <= 0;
          if (crossed || (Math.abs(this.vRef) < 1e-6 && Math.abs(vel.z) < 0.03) ||
              (this.brakeTime > 5 && Math.abs(vel.z) < 0.3)) {
            this.holdAlt = pos.z;
            this.verticalBraking = false;
            this.aRef = 0;
            this.shapeEnding = false;
          }
        }
      } else if (this.holdAlt === null) this.holdAlt = pos.z;
      // pos.z is down: if pos.z > holdAlt (below), need climb => vz negative
      vzDes = this.holdAlt === null ? 0 : clamp(g.positionP * (this.holdAlt - pos.z), -dn, up);
    } else {
      this.holdAlt = null;
      this.verticalBraking = false;
      vzDes = t > 0 ? -t * up : -t * dn;
    }
    let vzFeedForward = 0;
    if (this.verticalShaping) {
      vzDes = clamp(vzDes, -up, up);
      if (this.vRef === null) this.vRef = vel.z;
      const d = this.verticalParams.verticalDecelMaxMps2;
      const aMax = typeof d === "number" ? d :
        (mode.mode === "sport" ? d?.sport : mode.mode === "cine" ? d?.cine : d?.normal) ?? (mode.mode === "sport" ? 8 : 7.5);
      let jerk = this.verticalParams.verticalJerkMaxMps3 ?? 35;
      if (this.centreBrakingEnabled && Math.abs(t) < 0.02 && this.verticalBraking && this.shapeTarget !== 0) {
        this.brakeInitialSpeed = Math.abs(vel.z);
        const direction = this.brakeDirection;
        if (direction !== 0 && this.aRef * direction > 0) {
          this.aRef = 0;
          this.shapeEnding = false;
        }
        // Remove any reference lead so the setpoint starts from the actual speed.
        // After an S->N switch the aircraft may already be decelerating, so this is
        // not limited to the case where the reference acceleration is still speeding up.
        if (direction !== 0 && this.vRef !== null && vel.z * direction > 0 &&
            (this.vRef - vel.z) * direction > 0) {
          this.vRef = vel.z;
          this.shapeEnding = false;
        }
      }
      if (this.centreBrakingEnabled && this.verticalBraking && Number.isFinite(this.brakeInitialSpeed)) {
        // Shorter stops need a proportionally shorter deceleration ramp.
        const factor = this.verticalParams.verticalBrakeJerkFactor ?? this.defaultVerticalBrakeJerkFactor;
        if (factor > 0 && this.brakeInitialSpeed > 0) {
          jerk = Math.max(jerk, factor * aMax * aMax / this.brakeInitialSpeed);
        }
      }
      if (this.holdAlt !== null) {
        // Settled altitude hold: the position loop provides its own smooth correction.
        this.vRef = vzDes;
        this.aRef = 0;
        this.shapeEnding = false;
      } else {
        const previousA = this.aRef;
        this.shapeVertical(vzDes, aMax, jerk, dt);
        // First-order motor lag: command a + tau*da/dt so actual acceleration follows the reference.
        const jerkRef = (this.aRef - previousA) / dt;
        const tau = jerkRef < 0 ? this.motorTauUpS : this.motorTauDownS;
        vzFeedForward = this.aRef + tau * jerkRef;
      }
      vzDes = this.vRef as number;
    }

    // Tighter vertical tracking for the shaped reference; horizontal gains are unchanged.
    const zp = this.verticalShaping ? Math.max(g.velocityP, 6) : g.velocityP;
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
    if (this.verticalShaping) {
      // Conditional integration: freeze the vertical integral when acceleration or available thrust saturates
      // and the error would push further into saturation.
      const raw = vzFeedForward + zp * ez + g.velocityI * this.velInt.z;
      const zbNow = qrotate(q, v3(0, 0, -1));
      const fullThrust = this.mass * -(raw - G - dz) / Math.max(0.5, -zbNow.z);
      const upSat = raw < -Math.max(g.maxVerticalAccelMps2, 9.0) || fullThrust > this.maxThrustN;
      const downSat = raw > Math.max(g.maxVerticalAccelMps2, 9.0) || fullThrust < 0;
      if ((upSat && ez < 0) || (downSat && ez > 0)) {
        this.velInt = v3(this.velInt.x, this.velInt.y, prevInt.z);
      }
    }
    const zLimit = this.verticalShaping ? Math.max(g.maxVerticalAccelMps2, 9.0) : g.maxVerticalAccelMps2;
    let az = clamp(vzFeedForward + zp * ez + g.velocityI * this.velInt.z, -zLimit, zLimit);
    if (this.verticalShaping) {
      // Downward acceleration is provided by gravity and drag; motors do not produce negative thrust.
      az = Math.min(az, 0.95 * G);
      // Speed envelope: if already near a cap, reject any command that would increase the excess speed.
      if (vel.z < -up) az = Math.max(az, Math.min(g.maxVerticalAccelMps2, -zp * (vel.z + up)));
      if (vel.z > dn) az = Math.min(az, Math.max(-g.maxVerticalAccelMps2, -zp * (vel.z - dn)));
    }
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
