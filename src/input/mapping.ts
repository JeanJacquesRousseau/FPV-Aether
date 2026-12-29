import { clamp } from "../physics/math";
import type { AxisCalibration, AxisName, AxisSettings, ThrottleMode } from "./types";

/** Map a raw axis through calibration into -1..1, with center at 0. */
export function applyCalibration(raw: number, cal: AxisCalibration): number {
  const center = cal.center;
  if (raw >= center) {
    const span = cal.max - center;
    if (span <= 1e-6) return 0;
    return clamp((raw - center) / span, 0, 1);
  }
  const span = center - cal.min;
  if (span <= 1e-6) return 0;
  return clamp((raw - center) / span, -1, 0);
}

export function applyDeadzone(value: number, deadzone: number): number {
  const dz = clamp(deadzone, 0, 0.95);
  const abs = Math.abs(value);
  if (abs <= dz) return 0;
  const scaled = (abs - dz) / (1 - dz);
  return Math.sign(value) * scaled;
}

export function applyExpo(value: number, expo: number): number {
  const x = clamp(value, -1, 1);
  const e = clamp(expo, 0, 1);
  return x * (1 - e) + e * x * x * x;
}

export function processAxis(raw: number, cal: AxisCalibration, settings: AxisSettings): number {
  let value = applyCalibration(raw, cal);
  if (settings.invert) value = -value;
  value = applyDeadzone(value, settings.deadzone);
  return applyExpo(value, settings.expo);
}

/**
 * Convert the processed throttle axis (-1..1, +1 = stick up) into 0..1.
 * Incremental mode is handled by the caller because it needs previous throttle and dt.
 */
export function throttleFromAxis(axis: number, mode: ThrottleMode, hoverThrottle = 0.5): number {
  const x = clamp(axis, -1, 1);
  switch (mode) {
    case "center-zero":
      // Self-centering stick: rest is 0%, full up is 100%. Down stays at 0%.
      return clamp(x, 0, 1);
    case "full-range":
      // Entire travel maps 0..100%. A centering stick rests near 50%.
      return (x + 1) * 0.5;
    case "center-hover": {
      // Rest is the hover throttle. Up to 100%, down to 0%.
      const hover = clamp(hoverThrottle, 0.05, 0.95);
      return x >= 0 ? hover + x * (1 - hover) : hover * (x + 1);
    }
    case "incremental":
      return 0;
  }
}

export function stepIncrementalThrottle(
  current: number,
  axis: number,
  dt: number,
  ratePerSecond = DEFAULT_INCREMENTAL_RATE,
): number {
  return clamp(current + axis * ratePerSecond * dt, 0, 1);
}

export { STANDARD_BINDINGS as DS4_MODE2_BINDINGS } from "./bindings";

/** DualShock 4 / standard mapping, mode 2. Raw Gamepad axes: up is negative. */
export const DS4_MODE2_AXES: Record<AxisName, number> = {
  yaw: 0,
  throttle: 1,
  roll: 2,
  pitch: 3,
};

/** User Invert defaults. Hardware invert lives on the mapping profile. */
export const DEFAULT_INVERT: Record<AxisName, boolean> = {
  throttle: false,
  yaw: false,
  pitch: false,
  roll: false,
};

export const DEFAULT_INCREMENTAL_RATE = 0.8;
