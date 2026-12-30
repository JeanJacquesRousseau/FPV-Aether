/**
 * Crash / bump / landing classification and disarm logic (v1.3).
 *
 * Thresholds are estimates chosen from typical multirotor behaviour; no public standard defines them.
 *  - landing: touchdown with normal impact speed < 2.0 m/s and tilt < 30 deg. No disarm.
 *  - bump:    impact speed 2.0..crashSpeed, aircraft stays upright. No disarm.
 *  - crash:   normal impact speed >= crashSpeed (6 m/s, about a 1.8 m drop), or a contact force
 *             >= 25 g while the airframe rotates faster than 300 deg/s, or tipped over (tilt > 60 deg)
 *             while touching for 0.5 s.
 * Betaflight-style aircraft (acro/angle available): a crash disarms when crashDisarm is enabled
 * (Betaflight crash_recovery has a DISARM option but crash recovery is OFF by default; we default
 * crashDisarm to true for the simulator so a crashed quad stops).
 * DJI GPS aircraft (class dji_camera, dji_fpv in GPS modes): motors stop on crash or tip-over.
 * Runaway takeoff prevention (Betaflight default on): within the first flight after arming, before
 * stable flight, disarm if |PID sum| >= 600 on any axis and the gyro exceeds 15 deg/s roll/pitch or
 * 50 deg/s yaw for 75 ms. Deactivates once throttle > 20 % has been held for 500 ms in flight.
 */
import { deg2rad, rad2deg, G } from "./math";

export type ImpactClass = "none" | "landing" | "bump" | "crash";
export type DisarmReason = "none" | "pilot" | "crash" | "tipover" | "runaway" | "water";

export const CRASH = {
  landingMaxSpeed: 1.5,
  landingMaxTiltDeg: 30,
  crashSpeed: 6.0,
  crashAccelG: 25,
  crashRateDps: 300,
  tipOverDeg: 60,
  tipOverTimeS: 0.5,
  rtpPidSum: 600,
  rtpGyroRpDps: 15,
  rtpGyroYawDps: 50,
  rtpTimeS: 0.075,
  rtpStableThrottle: 0.2,
  rtpStableTimeS: 0.5,
};

export class CrashDetector {
  impact: ImpactClass = "none";
  lastImpact: ImpactClass = "none";
  disarmed: DisarmReason = "none";
  crashed = false;
  impacts = 0;
  private tipTime = 0;
  private tipGapTime = 0;
  /** Brief numerical/contact losses tolerated by tip-over detection, for all aircraft. */
  tipOverContactGraceS = 0.1;
  private rtpTime = 0;
  private stableTime = 0;
  rtpActive = true;
  /** Peak contact acceleration of the last step, g. */
  lastContactG = 0;

  reset(): void {
    this.impact = "none"; this.lastImpact = "none"; this.disarmed = "none"; this.crashed = false;
    this.impacts = 0; this.tipTime = 0; this.tipGapTime = 0; this.rtpTime = 0; this.stableTime = 0; this.rtpActive = true; this.lastContactG = 0;
  }

  /** Classify one step. Returns the class of an impact that happened this step. */
  classify(o: { impactSpeed: number; touching: boolean; contactForceN: number; mass: number; tiltDeg: number; rateDps: number; material: string | null; dt: number }): ImpactClass {
    this.impact = "none";
    this.lastContactG = o.contactForceN / (o.mass * G);
    if (o.impactSpeed > 0) {
      this.impacts++;
      if (o.material === "water") this.impact = "crash";
      else if (o.impactSpeed >= CRASH.crashSpeed) this.impact = "crash";
      else if (o.impactSpeed >= CRASH.landingMaxSpeed || o.tiltDeg >= CRASH.landingMaxTiltDeg) this.impact = "bump";
      else this.impact = "landing";
      this.lastImpact = this.impact;
    } else if (o.touching && this.lastContactG >= CRASH.crashAccelG && o.rateDps >= CRASH.crashRateDps) {
      this.impact = "crash"; this.lastImpact = "crash";
    }
    if (o.touching && o.tiltDeg > CRASH.tipOverDeg) {
      this.tipGapTime = 0;
      this.tipTime += o.dt;
      if (this.tipTime >= CRASH.tipOverTimeS && this.impact !== "crash") { this.impact = "crash"; this.lastImpact = "crash"; }
    } else if (!o.touching && this.tipOverContactGraceS > 0 && o.tiltDeg >= CRASH.tipOverDeg - 10 && this.tipTime > 0) {
      // Resting contact can chatter. Preserve accumulated contact time across short gaps;
      // time spent out of contact is not counted. A sustained separation clears the timer.
      this.tipGapTime += o.dt;
      if (this.tipGapTime > this.tipOverContactGraceS) { this.tipTime = 0; this.tipGapTime = 0; }
    } else if (!o.touching || o.tiltDeg < CRASH.tipOverDeg - 10) { this.tipTime = 0; this.tipGapTime = 0; }
    if (this.impact === "crash") this.crashed = true;
    return this.impact;
  }

  tippedOver(): boolean { return this.tipTime >= CRASH.tipOverTimeS; }

  /** Runaway takeoff prevention. Returns true when it trips. */
  runaway(pid: [number, number, number], gyroDps: [number, number, number], throttle: number, airborne: boolean, dt: number): boolean {
    if (!this.rtpActive) return false;
    if (airborne && throttle > CRASH.rtpStableThrottle) {
      this.stableTime += dt;
      if (this.stableTime >= CRASH.rtpStableTimeS) { this.rtpActive = false; return false; }
    }
    const big = Math.max(Math.abs(pid[0]), Math.abs(pid[1]), Math.abs(pid[2])) >= CRASH.rtpPidSum;
    const fast = Math.abs(gyroDps[0]) > CRASH.rtpGyroRpDps || Math.abs(gyroDps[1]) > CRASH.rtpGyroRpDps || Math.abs(gyroDps[2]) > CRASH.rtpGyroYawDps;
    if (big && fast) this.rtpTime += dt; else this.rtpTime = 0;
    return this.rtpTime >= CRASH.rtpTimeS;
  }
}

export function tiltDeg(upBodyZworld: number): number {
  return rad2deg(Math.acos(Math.max(-1, Math.min(1, -upBodyZworld))));
}
export { deg2rad };
