/**
 * Simulated DJI-style link telemetry. GPS, bitrate, and latency stay cosmetic.
 * Signal bars come from the sim-layer link-quality model.
 */
import type { LinkQualitySample } from "../../sim/linkQuality";

export interface SimulatedLink {
  gpsSats: number;
  signalBars: number;
  bitrateMbps: number;
  latencyMs: number;
  quality: number;
}

export function simulateLink(
  timeS: number,
  distanceHomeM: number,
  signalLost: boolean,
  link?: Pick<LinkQualitySample, "bars" | "quality" | "lost"> | null,
): SimulatedLink {
  if (signalLost || link?.lost) {
    return { gpsSats: 0, signalBars: 0, bitrateMbps: 0, latencyMs: 999, quality: 0 };
  }
  const t = Math.max(0, timeS);
  const dist = Math.max(0, distanceHomeM);
  const wander = Math.sin(t * 0.17) * 1.4 + Math.sin(t * 0.041) * 0.6;
  const gpsSats = clampInt(Math.round(20 + wander), 18, 22);
  const quality = link ? clamp(link.quality, 0, 1) : 1;
  const signalBars = link ? Math.max(0, Math.min(5, Math.round(link.bars))) : 5;
  const fade = 1 - quality;
  const bitrateMbps = clamp(49.6 - fade * 18 - (5 - signalBars) * 1.1 + Math.sin(t * 0.3) * 0.25, 18, 50);
  const latencyMs = clamp(28 + fade * 16 + (5 - signalBars) * 1.5 + Math.sin(t * 0.21) * 0.4, 24, 60);
  void dist;
  return { gpsSats, signalBars, bitrateMbps, latencyMs, quality };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampInt(value: number, min: number, max: number): number {
  return Math.round(clamp(value, min, max));
}
