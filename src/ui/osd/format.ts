export type SpeedUnit = "kmh" | "mps";
export type FlightTimeMode = "elapsed" | "remaining";

/** Horizontal speed below this is shown as zero. */
export const SPEED_DEADBAND_MPS = 0.3;
/** Distances inside this radius count as still at home. */
export const HOME_DISTANCE_DEADBAND_M = 0.5;
/** Height stays at 0 until it leaves this band, then stays off 0 until it re-enters. */
export const HOME_HEIGHT_DEADBAND_M = 0.2;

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

/** Instantaneous horizontal speed. Zero only while the craft is at rest on the ground. */
export function displayGroundSpeedMps(speedMps: number, armed: boolean, onGround: boolean): number {
  void armed;
  const horizontal = Math.max(0, speedMps);
  if (onGround && horizontal < SPEED_DEADBAND_MPS) return 0;
  return horizontal;
}

export function formatAltitudeM(heightM: number): string {
  const height = heightM;
  if (Math.abs(height) < 10) return `H ${height.toFixed(1)}m`;
  return `H ${Math.round(height)}m`;
}

/**
 * Height above the recorded home point.
 * Before takeoff, and for tiny contact negatives, the goggle readout stays at 0.
 */
export function displayHomeHeightM(heightM: number, tookOff: boolean, previousM = 0): number {
  if (!tookOff) return 0;
  // Relative to home elevation. Negative means below home. Hysteresis stops rest flicker.
  if (Math.abs(previousM) < 1e-6) return Math.abs(heightM) <= HOME_HEIGHT_DEADBAND_M ? 0 : heightM;
  return Math.abs(heightM) < HOME_HEIGHT_DEADBAND_M * 0.5 ? 0 : heightM;
}

export function formatHomeDistanceM(distanceM: number): string {
  const distance = Math.max(0, distanceM);
  if (distance < 10) return `D ${distance.toFixed(1)}m`;
  if (distance < 1000) return `D ${Math.round(distance)}m`;
  return `D ${(distance / 1000).toFixed(2)}km`;
}

export function displayHomeDistanceM(distanceM: number): number {
  return distanceM < HOME_DISTANCE_DEADBAND_M ? 0 : distanceM;
}

/** Seconds of hover left in the usable pack at the given current. */
export function remainingFlightSeconds(soc: number, currentA: number, capacityMah: number, usableFraction: number): number {
  const remainingMah = Math.max(0, Math.min(1, soc) * capacityMah * usableFraction);
  const drawA = Math.max(currentA, 0.05);
  return (remainingMah / (drawA * 1000)) * 3600;
}

/**
 * Hover current from the catalog hover-power model.
 * DJI FPV: 147.22 W at 22.2 V is about 6.63 A, and a full usable pack lasts about 16.3 min.
 */
export function catalogHoverCurrentA(hoverPowerW: number, nominalVoltageV: number): number {
  return hoverPowerW / Math.max(nominalVoltageV, 1);
}

export function hoverEnduranceSeconds(capacityMah: number, usableFraction: number, hoverCurrentA: number): number {
  return remainingFlightSeconds(1, hoverCurrentA, capacityMah, usableFraction);
}

/**
 * Continuous 8 s EMA of pack current. The average never resets in flight.
 * The readout tracks that estimate with a slew limit of 15 s per second in
 * either direction, never exceeds the hover endurance left in the pack, and
 * while armed counts down at least in real time.
 */
export class HoverCurrentFilter {
  private emaA: number | null = null;
  private displayedS: number | null = null;

  reset(): void {
    this.emaA = null;
    this.displayedS = null;
  }

  sample(currentA: number, dtS: number, hoverCurrentA: number, armed: boolean): number {
    const hover = Math.max(hoverCurrentA, 0.05);
    const measured = armed ? Math.max(currentA, 0) : hover;
    const tauS = 8;
    const alpha = 1 - Math.exp(-Math.max(dtS, 0) / tauS);
    if (this.emaA == null) this.emaA = Math.max(measured, hover);
    else this.emaA += alpha * (measured - this.emaA);
    return Math.max(this.emaA, hover);
  }

  readout(rawS: number, ceilingS: number, dtS: number, armed: boolean): number {
    const ceiling = Math.max(0, ceilingS);
    const target = Math.min(Math.max(0, rawS), ceiling);
    if (this.displayedS == null) {
      this.displayedS = target;
      return target;
    }
    const dt = Math.max(dtS, 0);
    const maxStep = 15 * dt;
    let next = this.displayedS + Math.max(-maxStep, Math.min(maxStep, target - this.displayedS));
    next = Math.min(next, ceiling);
    // A recovered estimate may rise, but armed flight still has to keep counting down
    // when the estimate itself is not above the current readout.
    if (armed && target <= this.displayedS) next = Math.min(next, this.displayedS - dt);
    this.displayedS = Math.max(0, next);
    return this.displayedS;
  }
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
