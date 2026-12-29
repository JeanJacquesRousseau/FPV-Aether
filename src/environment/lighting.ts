import type { EnvironmentConfig } from "./types";

/**
 * Two-stream transmittance of a non-absorbing cloud layer:
 * T = 2 / (2 + (1 - g) * tau).
 * Colorado State University AT622, section 15, example 15.3, eq. (15.20b):
 * https://reef.atmos.colostate.edu/~odell/at622/stephens_notes/AT622_section15.pdf
 * Water-cloud asymmetry g is 0.8–0.85 (same source). Optical depths below are
 * parameter choices for the simulator's thick overcast rendering.
 */
export const CLOUD_ASYMMETRY = 0.85;

export interface LightingFactors {
  opticalDepth: number;
  /** Direct-sun multiplier from cloud optical depth. */
  cloud: number;
  /** Direct-sun multiplier across the horizon. */
  horizon: number;
  /** Product of cloud and horizon factors. */
  direct: number;
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}
function smooth(x: number): number {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

export function cloudOpticalDepth(config: Readonly<EnvironmentConfig>): number {
  const cover = clamp01(config.visual.cloudCover);
  // Overcast deck develops smoothly as sky cover goes from 50% to 90%.
  const deck = smooth((cover - 0.5) / 0.4);
  const thickness = Math.max(0, config.visual.cloudThicknessM);
  // Effective optical depth for the directional component; capped very thick clouds.
  const tau = Math.min(250, 100 + 0.02 * Math.max(0, thickness - 400));
  return deck * tau;
}

export function cloudTransmittance(opticalDepth: number): number {
  return 2 / (2 + (1 - CLOUD_ASYMMETRY) * Math.max(0, opticalDepth));
}

/** Smooth direct-sun fade: 1 at +2 degrees and above, exactly 0 at -4 degrees and below. */
export function directSunHorizon(elevationDeg: number): number {
  return smooth((elevationDeg + 4) / 6);
}

export function lightingFactors(config: Readonly<EnvironmentConfig>, elevationDeg: number, out: LightingFactors): LightingFactors {
  out.opticalDepth = cloudOpticalDepth(config);
  out.cloud = cloudTransmittance(out.opticalDepth);
  out.horizon = directSunHorizon(elevationDeg);
  out.direct = out.cloud * out.horizon;
  return out;
}
