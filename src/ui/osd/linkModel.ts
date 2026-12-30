/**
 * Simulated DJI-style link telemetry. Deterministic, not a radio model.
 * GPS stays in 18–22 sats, bitrate sits near 50 Mbps, latency near 28 ms.
 */
export interface SimulatedLink {
  gpsSats: number;
  signalBars: number;
  bitrateMbps: number;
  latencyMs: number;
}

export function simulateLink(timeS: number, distanceHomeM: number, signalLost: boolean): SimulatedLink {
  if (signalLost) {
    return { gpsSats: 0, signalBars: 0, bitrateMbps: 0, latencyMs: 999 };
  }
  const t = Math.max(0, timeS);
  const dist = Math.max(0, distanceHomeM);
  // Slow deterministic wander, no Math.random.
  const wander = Math.sin(t * 0.17) * 1.4 + Math.sin(t * 0.041) * 0.6;
  const gpsSats = clampInt(Math.round(20 + wander), 18, 22);
  const fade = dist / 1800;
  const signalBars = clampInt(Math.round(4 - fade * 3.2 - (dist > 900 ? 0.4 : 0)), 1, 4);
  const bitrateMbps = clamp(49.6 - fade * 8 - (4 - signalBars) * 1.1 + Math.sin(t * 0.3) * 0.25, 18, 50);
  const latencyMs = clamp(28 + fade * 10 + (4 - signalBars) * 1.5 + Math.sin(t * 0.21) * 0.4, 24, 60);
  return { gpsSats, signalBars, bitrateMbps, latencyMs };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampInt(value: number, min: number, max: number): number {
  return Math.round(clamp(value, min, max));
}
