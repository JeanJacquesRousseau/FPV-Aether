/**
 * Calm tropical sea parameters for the Puerto Plata release. Pure functions, rendering only.
 */

/** Cox and Munk (1954) clean-surface slope variances, wind U at 12.5 m in m/s. */
export function coxMunkSlopeVariance(windMps: number): { along: number; cross: number; total: number } {
  const u = Math.max(0, windMps);
  const along = 0.000 + 3.16e-3 * u;
  const cross = 0.003 + 1.92e-3 * u;
  return { along, cross, total: along + cross };
}

/** Unpolarised Fresnel reflectance of water, n = 1.333. F0 = 0.0204. */
export function waterFresnel(cosTheta: number, f0 = 0.0204): number {
  const c = Math.min(1, Math.max(0, cosTheta));
  return f0 + (1 - f0) * Math.pow(1 - c, 5);
}

/** GGX roughness that reproduces a Cox-Munk total slope variance (Beckmann α = sqrt(total variance)). */
export function seaRoughnessFromWind(windMps: number): number {
  return Math.sqrt(coxMunkSlopeVariance(windMps).total);
}

/** Deep-water wavelength of a swell with period T, metres. */
export function deepWaterWavelengthM(periodS: number): number {
  return 9.80665 * periodS * periodS / (2 * Math.PI);
}

/**
 * Swell amplitude factor in shallow water from Green's law, clamped; depth in metres.
 */
export function shoalingFactor(depthM: number, periodS: number): number {
  const l0 = deepWaterWavelengthM(periodS);
  const d = Math.max(0.05, depthM);
  if (d > l0 / 2) return 1;
  // Approximate shallow/intermediate group velocity ratio.
  const k = 2 * Math.PI / l0;
  const n = 0.5 * (1 + 2 * k * d / Math.sinh(2 * k * d));
  const c = Math.sqrt(9.80665 / k * Math.tanh(k * d));
  const c0 = 9.80665 * periodS / (2 * Math.PI);
  return Math.min(2.5, Math.sqrt(c0 / (2 * n * c)));
}

/**
 * Breaking criterion: a wave breaks when its height exceeds ~0.78 of the local depth.
 * Returns the foam weight 0..1 for shore break.
 */
export function shoreFoam(waveHeightM: number, depthM: number): number {
  if (depthM <= 0) return 1;
  const ratio = waveHeightM / depthM;
  const t = Math.min(1, Math.max(0, (ratio - 0.55) / (0.78 - 0.55)));
  return t * t * (3 - 2 * t);
}

/** Blend weight of the shallow colour: 1 at depth ≤ shallowM, 0 at depth ≥ deepM. */
export function shallowWeight(depthM: number, shallowM: number, deepM: number): number {
  const t = Math.min(1, Math.max(0, (depthM - shallowM) / (deepM - shallowM)));
  return 1 - t * t * (3 - 2 * t);
}
