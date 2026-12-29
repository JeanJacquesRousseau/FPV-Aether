import type { AxisName } from "./types";

/**
 * Canonical RC frame, Betaflight rcCommand style.
 * throttle 0..1; roll/pitch/yaw -1..1.
 * roll +1 = stick right; pitch +1 = stick forward = nose down; yaw +1 = stick right.
 */
export interface RcCommand {
  throttle: number;
  roll: number;
  pitch: number;
  yaw: number;
}

/** Canonical value produced by the Bind axes prompt for each channel. */
export const BIND_PROMPT_CANONICAL: Record<AxisName, number> = {
  yaw: 1,
  throttle: 1,
  roll: 1,
  pitch: -1, // prompt is pitch back; canonical +1 is stick forward
};

export function hardwareInvertForPrompt(rawDelta: number, name: AxisName): boolean {
  const desired = BIND_PROMPT_CANONICAL[name];
  if (rawDelta === 0) return false;
  return Math.sign(rawDelta) !== Math.sign(desired);
}
