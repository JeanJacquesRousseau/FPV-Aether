/**
 * Cascaded shadow map layout for low-altitude FPV. Distances are metres from the camera.
 */
export interface ShadowCascadeLayout {
  readonly cascades: number;
  readonly mapSize: number;
  /** Far distance of each cascade, metres. */
  readonly splitsM: readonly number[];
  readonly filter: "none" | "pcf" | "pcss";
}

export const FPV_SHADOW_LAYOUTS: Readonly<Record<"low" | "medium" | "high", ShadowCascadeLayout>> = Object.freeze({
  low: { cascades: 1, mapSize: 1024, splitsM: [60], filter: "pcf" },
  medium: { cascades: 3, mapSize: 1024, splitsM: [18, 60, 180], filter: "pcf" },
  high: { cascades: 4, mapSize: 2048, splitsM: [12, 40, 120, 350], filter: "pcss" },
});

/** Practical split scheme (Zhang et al. 2006): blend of logarithmic and uniform splits. */
export function practicalSplits(nearM: number, farM: number, cascades: number, lambda = 0.7): number[] {
  const out: number[] = [];
  for (let i = 1; i <= cascades; i++) {
    const f = i / cascades;
    const log = nearM * Math.pow(farM / nearM, f);
    const uni = nearM + (farM - nearM) * f;
    out.push(lambda * log + (1 - lambda) * uni);
  }
  return out;
}

/** World size of one shadow texel for a cascade covering radiusM, metres. */
export function shadowTexelM(radiusM: number, mapSize: number): number {
  return 2 * radiusM / mapSize;
}
