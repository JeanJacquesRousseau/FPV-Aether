export type SpeedUnit = "kmh" | "mps";

export const LOW_BATTERY_SOC = 0.3;
export const CRITICAL_BATTERY_SOC = 0.15;

export type BatteryBand = "ok" | "low" | "critical";

export function batteryBand(soc: number): BatteryBand {
  if (soc <= CRITICAL_BATTERY_SOC) return "critical";
  if (soc <= LOW_BATTERY_SOC) return "low";
  return "ok";
}

export function formatBatteryPercent(soc: number): string {
  const pct = Math.round(Math.min(1, Math.max(0, soc)) * 100);
  return `${pct}%`;
}

export function formatVoltage(volts: number): string {
  return `${volts.toFixed(1)}V`;
}

/** DJI goggle clock: 00'00" through 99'59". */
export function formatFlightTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.min(99, Math.floor(clamped / 60));
  const secs = Math.floor(clamped - mins * 60);
  return `${String(mins).padStart(2, "0")}'${String(secs).padStart(2, "0")}"`;
}

export function formatSpeed(speedMps: number, unit: SpeedUnit): string {
  const horizontal = Math.max(0, speedMps);
  if (unit === "mps") return `${horizontal.toFixed(1)} m/s`;
  return `${(horizontal * 3.6).toFixed(1)} km/h`;
}

export function formatAltitudeM(heightM: number): string {
  const height = Math.max(0, heightM);
  if (height < 10) return `H ${height.toFixed(1)}m`;
  return `H ${Math.round(height)}m`;
}

export function formatHomeDistanceM(distanceM: number): string {
  const distance = Math.max(0, distanceM);
  if (distance < 10) return `D ${distance.toFixed(1)}m`;
  if (distance < 1000) return `D ${Math.round(distance)}m`;
  return `D ${(distance / 1000).toFixed(2)}km`;
}

export function formatGpsSats(count: number): string {
  return String(Math.max(0, Math.round(count)));
}

export function formatBitrateMbps(mbps: number): string {
  return `${mbps.toFixed(1)}Mbps`;
}

export function formatLatencyMs(ms: number): string {
  return `${Math.round(ms)}ms`;
}

export function djiModeLetter(mode: string): "N" | "S" | "M" {
  if (mode === "sport") return "S";
  if (mode === "acro" || mode === "manual") return "M";
  return "N";
}
