/**
 * DualShock 4 input, W3C Gamepad API "standard" mapping, Mode 2.
 *   axes[0] left X  -> yaw   (+ right)
 *   axes[1] left Y  -> throttle (Gamepad: up = -1)  [spring-centred stick]
 *   axes[2] right X -> roll  (+ right)
 *   axes[3] right Y -> pitch (Gamepad: up = -1; stick forward/up = pitch forward = +1 in Betaflight sign)
 *
 * Throttle modes for the centring left stick:
 *   "centredHover": centre = hover throttle; up half hover..1, down half hover..0 (default for acro/angle)
 *   "direct": full down 0, centre 0.5, full up 1
 * In GPS modes the left stick Y is a climb-rate command with centre = hold altitude, so "direct" mapping is used.
 */
import { clamp } from "./math";
import type { PilotInput } from "./simulator";

export interface StickCalibration {
  centre: number;
  min: number;
  max: number;
}

export interface GamepadConfig {
  deadzone: number;                 // per-axis, 0..0.3
  /**
   * "centredHover": absolute; centre = hover throttle, up = 1, down = 0.
   * "direct": absolute; full down = 0, centre = 0.5, full up = 1.
   * "incremental": throttle integrates stick deflection over time (rate mode), like a non-centring throttle.
   */
  throttleMode: "centredHover" | "direct" | "incremental";
  /** incremental mode: throttle change per second at full stick deflection (1/s). */
  incrementalRatePerS: number;
  hoverThrottle: number;            // used by centredHover
  invertPitch: boolean;
  calibration: { lx: StickCalibration; ly: StickCalibration; rx: StickCalibration; ry: StickCalibration };
}

const unit = (): StickCalibration => ({ centre: 0, min: -1, max: 1 });

export const DEFAULT_GAMEPAD_CONFIG: GamepadConfig = {
  deadzone: 0.06,
  throttleMode: "centredHover",
  hoverThrottle: 0.3,
  incrementalRatePerS: 0.8,
  invertPitch: false,
  calibration: { lx: unit(), ly: unit(), rx: unit(), ry: unit() },
};

/** Map raw axis to [-1,1] using centre/min/max calibration. */
export function calibrate(raw: number, c: StickCalibration): number {
  if (raw >= c.centre) {
    const span = c.max - c.centre;
    return span > 0 ? clamp((raw - c.centre) / span, 0, 1) : 0;
  }
  const span = c.centre - c.min;
  return span > 0 ? clamp((raw - c.centre) / span, -1, 0) : 0;
}

/** Per-axis deadzone with rescaling so full deflection still reaches ±1. */
export function deadzone(x: number, dz: number): number {
  if (Math.abs(x) <= dz) return 0;
  return (Math.sign(x) * (Math.abs(x) - dz)) / (1 - dz);
}

export class GamepadInput {
  private incrThrottle = 0;
  constructor(public cfg: GamepadConfig = DEFAULT_GAMEPAD_CONFIG) {}

  /** Reset incremental throttle (e.g. on reset/disarm). */
  resetThrottle(v = 0): void { this.incrThrottle = clamp(v, 0, 1); }
  get incrementalThrottle(): number { return this.incrThrottle; }

  /**
   * Convert raw standard-mapping axes to pilot input.
   * @param dt frame time in s, only used by "incremental" throttle mode.
   */
  map(axes: ArrayLike<number>, dt = 0): PilotInput {
    const c = this.cfg.calibration;
    const dz = this.cfg.deadzone;
    const lx = deadzone(calibrate(axes[0] ?? 0, c.lx), dz);
    const ly = calibrate(axes[1] ?? 0, c.ly); // throttle: no deadzone removal of travel, small centre deadzone below
    const rx = deadzone(calibrate(axes[2] ?? 0, c.rx), dz);
    const ry = deadzone(calibrate(axes[3] ?? 0, c.ry), dz);

    const up = -ly; // +1 = stick up
    let throttle: number;
    if (this.cfg.throttleMode === "centredHover") {
      const h = this.cfg.hoverThrottle;
      const u = Math.abs(up) < dz ? 0 : (Math.sign(up) * (Math.abs(up) - dz)) / (1 - dz);
      throttle = u >= 0 ? h + u * (1 - h) : h + u * h;
    } else if (this.cfg.throttleMode === "incremental") {
      const u = Math.abs(up) < dz ? 0 : (Math.sign(up) * (Math.abs(up) - dz)) / (1 - dz);
      this.incrThrottle = clamp(this.incrThrottle + u * this.cfg.incrementalRatePerS * dt, 0, 1);
      throttle = this.incrThrottle;
    } else {
      throttle = (up + 1) / 2;
    }
    const pitch = this.cfg.invertPitch ? ry : -ry;
    return { roll: rx, pitch, yaw: lx, throttle: clamp(throttle, 0, 1) };
  }
}

/** True if the gamepad id looks like a DualShock 4 (Sony 054c: 05c4 / 09cc / 0ba0). */
export function isDualShock4(id: string): boolean {
  const s = id.toLowerCase();
  return (s.includes("054c") && (s.includes("05c4") || s.includes("09cc") || s.includes("0ba0")))
    || s.includes("dualshock 4") || s.includes("wireless controller");
}

/**
 * Recommended PS4 DualShock 4 Mode 2 configuration for the DJI FPV per flight mode.
 * - Normal / Sport: left stick Y is a centred climb-rate command (direct mapping; centre = 0.5 = hold altitude).
 * - Manual (acro): spring-centred left stick defaults to centredHover at calibrated hoverThrottle
 *   (callers may override throttleMode to "direct" or "incremental" if preferred).
 * - Deadzone 0.06 absorbs typical DS4 potentiometer drift (~0.03-0.05) without losing fine control.
 */
export function djiFpvDs4Config(
  mode: "normal" | "sport" | "acro" | "angle" = "normal",
  hoverThrottle = 0.58,
  manualThrottleMode: "centredHover" | "direct" | "incremental" = "centredHover",
): GamepadConfig {
  const gps = mode === "normal" || mode === "sport";
  return {
    ...DEFAULT_GAMEPAD_CONFIG,
    deadzone: 0.06,
    throttleMode: gps ? "direct" : manualThrottleMode,
    hoverThrottle,
    calibration: { lx: unit(), ly: unit(), rx: unit(), ry: unit() },
  };
}
