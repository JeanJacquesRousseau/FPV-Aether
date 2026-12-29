import { clamp, type WindConfig } from "./types";

const DEG = Math.PI / 180;

/** Mean open-terrain wind speed. Height is above bare terrain, in metres. */
export function windSpeedAtHeight(hAglM: number, w: Readonly<WindConfig>): number {
  if (w.speed10Mps <= 0) return 0;
  if (w.profile === "uniform") return w.speed10Mps;
  const h = clamp(hAglM, 0.5, 300);
  if (w.profile === "power") return w.speed10Mps * Math.pow(h / 10, w.powerExponent);
  const z0 = w.roughnessM;
  return w.speed10Mps * Math.log(Math.max(h, z0) / z0) / Math.log(10 / z0);
}

/** Unit vector pointing where the air moves, in north/east coordinates. */
export function windDirection(hAglM: number, w: Readonly<WindConfig>, out: { north: number; east: number }): void {
  const veer = w.profile === "uniform" ? 0 : w.veeringDegAt300m * clamp((hAglM - 10) / 290, 0, 1);
  const a = (w.fromDeg + veer) * DEG;
  out.north = -Math.cos(a);
  out.east = -Math.sin(a);
}
