/**
 * Betaflight-style rate PID per axis (simplified): P on error, I on error with limit,
 * D on measurement (negative gyro derivative), feedforward on setpoint derivative.
 * Gain scaling from betaflight src/main/flight/pid.h / pid_init.c (tag 2026.12.2):
 *   Kp = 0.032029 * P, Ki = 0.244381 * I, Kd = 0.000529 * D, Kf = 0.013754 * (F * 0.01)
 * Output units: "PID sum" where 1000 = full mixer authority (PID_MIXER_SCALING).
 */
import { clamp } from "./math";

export const PTERM_SCALE = 0.032029;
export const ITERM_SCALE = 0.244381;
export const DTERM_SCALE = 0.000529;
export const FEEDFORWARD_SCALE = 0.013754;
export const PID_MIXER_SCALING = 1000;

export interface PidGains { p: number; i: number; d: number; f: number }

export class RatePid {
  readonly kp: number;
  readonly ki: number;
  readonly kd: number;
  readonly kf: number;
  private iterm = 0;
  private prevGyro = 0;
  private prevSetpoint = 0;
  private dFiltered = 0;
  private fFiltered = 0;
  private relaxLpf = 0;
  /** Betaflight iterm relax (SETPOINT type): PT1 15 Hz on setpoint; I accumulation scaled by max(0, 1 - |sp - lpf| / 40 deg/s). */
  itermRelax = false;
  last = { P: 0, I: 0, D: 0, F: 0, sum: 0 };

  /**
   * @param dLpfHz PT1 cutoff on D term (Betaflight default dterm LPF1 ~100 Hz dyn min). 0 disables.
   * @param itermLimit absolute limit on I term (pid sum units). Default 0.8*500 = 400.
   */
  constructor(g: PidGains, private dLpfHz = 100, private itermLimit = 400, private fLpfHz = 0) {
    this.kp = PTERM_SCALE * g.p;
    this.ki = ITERM_SCALE * g.i;
    this.kd = DTERM_SCALE * g.d;
    this.kf = FEEDFORWARD_SCALE * (g.f * 0.01);
  }

  reset(): void {
    this.iterm = 0;
    this.prevGyro = 0;
    this.prevSetpoint = 0;
    this.dFiltered = 0;
    this.relaxLpf = 0;
  }

  /** One PID iteration. setpoint & gyro in deg/s. Returns PID sum. */
  update(setpoint: number, gyro: number, dt: number): number {
    const error = setpoint - gyro;
    const P = this.kp * error;

    let iErr = error;
    if (this.itermRelax) {
      const w = 2 * Math.PI * 15 * dt;
      this.relaxLpf += (w / (w + 1)) * (setpoint - this.relaxLpf);
      const hpf = Math.abs(setpoint - this.relaxLpf);
      iErr = error * Math.max(0, 1 - hpf / 40);
    }
    this.iterm = clamp(this.iterm + this.ki * dt * iErr, -this.itermLimit, this.itermLimit);

    // D on measurement: delta = -(gyro - prevGyro) / dt
    const delta = -(gyro - this.prevGyro) / dt;
    this.prevGyro = gyro;
    let Draw = this.kd * delta;
    if (this.dLpfHz > 0) {
      const w = 2 * Math.PI * this.dLpfHz * dt;
      const k = w / (w + 1);
      this.dFiltered += k * (Draw - this.dFiltered);
      Draw = this.dFiltered;
    }

    const spDelta = (setpoint - this.prevSetpoint) / dt;
    this.prevSetpoint = setpoint;
    let F = this.kf * spDelta;
    if (this.fLpfHz > 0) {
      const w = 2 * Math.PI * this.fLpfHz * dt;
      const k = w / (w + 1);
      this.fFiltered += k * (F - this.fFiltered);
      F = this.fFiltered;
    }

    const sum = P + this.iterm + Draw + F;
    this.last = { P, I: this.iterm, D: Draw, F, sum };
    return sum;
  }
}

/**
 * Angle mode outer loop (pidLevel, simplified): angleTarget = angleLimit * setpoint / maxRate,
 * rate setpoint = angleGain * (angleTarget - currentAngle), angleGain = levelP / 10.
 */
export function angleModeRateSetpoint(
  stickSetpointDps: number,
  maxRateDps: number,
  angleLimitDeg: number,
  currentAngleDeg: number,
  levelP: number,
): number {
  const target = clamp((angleLimitDeg * stickSetpointDps) / maxRateDps, -angleLimitDeg, angleLimitDeg);
  return (target - currentAngleDeg) * (levelP / 10);
}
