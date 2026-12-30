import { describe, expect, it } from "vitest";
import {
  batteryBand,
  djiModeLetter,
  displayGroundSpeedMps,
  displayHomeDistanceM,
  displayHomeHeightM,
  formatAltitudeM,
  formatBatteryPercent,
  formatFlightTime,
  formatHomeDistanceM,
  formatSpeed,
  formatVoltage,
  remainingFlightSeconds,
} from "../../src/ui/osd/format";
import { resolvePrompt } from "../../src/ui/osd/prompts";
import { simulateLink } from "../../src/ui/osd/linkModel";

describe("OSD formatters", () => {
  it("formats km/h by default and m/s when toggled", () => {
    expect(formatSpeed(10, "kmh")).toBe("36.0 km/h");
    expect(formatSpeed(10, "mps")).toBe("10.0 m/s");
    expect(formatSpeed(0, "kmh")).toBe("0.0 km/h");
    expect(displayGroundSpeedMps(1.2, false, true)).toBe(0);
    expect(displayGroundSpeedMps(0.2, true, false)).toBe(0);
    expect(displayGroundSpeedMps(0.4, true, false)).toBe(0.4);
  });

  it("keeps home height and distance at zero on the pad", () => {
    expect(displayHomeHeightM(-2.3, true, false)).toBe(0);
    expect(displayHomeHeightM(-0.3, false, false)).toBe(0);
    expect(displayHomeHeightM(-0.2, true, true)).toBe(0);
    expect(displayHomeHeightM(20, false, true)).toBe(20);
    expect(displayHomeDistanceM(0.3)).toBe(0);
    expect(formatHomeDistanceM(displayHomeDistanceM(0.3))).toBe("D 0.0m");
  });

  it("estimates remaining flight time from pack capacity and current", () => {
    expect(remainingFlightSeconds(1, 9, 2000, 0.9)).toBeCloseTo(720, 5);
    expect(remainingFlightSeconds(0.5, 0.1, 2000, 0.9)).toBeCloseTo(3240, 5);
  });

  it("rounds altitude and home distance the way the goggle readout does", () => {
    expect(formatAltitudeM(2.44)).toBe("H 2.4m");
    expect(formatAltitudeM(-1.24)).toBe("H -1.2m");
    expect(formatAltitudeM(12.6)).toBe("H 13m");
    expect(formatHomeDistanceM(4.26)).toBe("D 4.3m");
    expect(formatHomeDistanceM(120.4)).toBe("D 120m");
    expect(formatHomeDistanceM(1250)).toBe("D 1.25km");
  });

  it("formats flight time as MM'SS\"", () => {
    expect(formatFlightTime(0)).toBe("00'00\"");
    expect(formatFlightTime(65.9)).toBe("01'05\"");
    expect(formatFlightTime(17 * 60 + 2)).toBe("17'02\"");
  });

  it("applies battery percent rounding and warning thresholds", () => {
    expect(formatBatteryPercent(0.756)).toBe("76%");
    expect(formatVoltage(22.84)).toBe("22.8V");
    expect(batteryBand(0.31)).toBe("ok");
    expect(batteryBand(0.3)).toBe("low");
    expect(batteryBand(0.15)).toBe("critical");
    expect(batteryBand(0.01)).toBe("critical");
  });

  it("maps DJI flight modes to N, S, and M", () => {
    expect(djiModeLetter("normal")).toBe("N");
    expect(djiModeLetter("sport")).toBe("S");
    expect(djiModeLetter("acro")).toBe("M");
  });

  it("uses DJI-style prompts for lock, battery, crash, and signal loss", () => {
    expect(resolvePrompt({
      armed: false, crashed: false, crashHint: null, signalLost: false, batteryBand: "ok", armHint: null, rth: false,
    })?.text).toBe("Motors locked");
    expect(resolvePrompt({
      armed: true, crashed: false, crashHint: null, signalLost: false, batteryBand: "low", armHint: null, rth: false,
    })?.text).toBe("Aircraft battery low");
    expect(resolvePrompt({
      armed: true, crashed: false, crashHint: null, signalLost: false, batteryBand: "critical", armHint: null, rth: false,
    })?.tone).toBe("critical");
    expect(resolvePrompt({
      armed: false, crashed: true, crashHint: "CRASH: WATER", signalLost: false, batteryBand: "ok", armHint: null, rth: false,
    })?.text).toBe("Aircraft crashed in water");
    expect(resolvePrompt({
      armed: false, crashed: true, crashHint: "CRASH: TIP-OVER", signalLost: false, batteryBand: "ok", armHint: null, rth: false,
    })?.text).toBe("Aircraft tipped over");
    expect(resolvePrompt({
      armed: false, crashed: true, crashHint: "CRASH", signalLost: false, batteryBand: "ok", armHint: null, rth: false,
    })?.text).toBe("Aircraft crashed");
    expect(resolvePrompt({
      armed: false, crashed: false, crashHint: null, signalLost: true, batteryBand: "ok", armHint: null, rth: false,
    })?.text).toBe("RC signal lost");
  });

  it("keeps the simulated link deterministic and inside the published envelope", () => {
    const a = simulateLink(12, 40, false);
    const b = simulateLink(12, 40, false);
    expect(a).toEqual(b);
    expect(a.gpsSats).toBeGreaterThanOrEqual(18);
    expect(a.gpsSats).toBeLessThanOrEqual(22);
    expect(a.bitrateMbps).toBeGreaterThan(40);
    expect(a.bitrateMbps).toBeLessThanOrEqual(50);
    expect(a.latencyMs).toBeGreaterThanOrEqual(24);
    expect(simulateLink(12, 40, true).signalBars).toBe(0);
    expect(simulateLink(12, 1600, false).signalBars).toBeLessThan(simulateLink(12, 10, false).signalBars);
  });
});
