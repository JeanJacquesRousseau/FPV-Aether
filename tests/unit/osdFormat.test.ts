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
  formatBitrateMbps,
  formatLatencyMs,
  formatSpeed,
  formatVoltage,
  HoverCurrentFilter,
  catalogHoverCurrentA,
  hoverEnduranceSeconds,
  remainingFlightSeconds,
} from "../../src/ui/osd/format";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { analogCharset, analogGlyphHasInk, analogGlyphMask } from "../../src/ui/osd/analogCharset";
import { resolvePrompt as resolvePromptForCharset } from "../../src/ui/osd/prompts";
import { resolvePrompt } from "../../src/ui/osd/prompts";
import { simulateLink } from "../../src/ui/osd/linkModel";

describe("OSD formatters", () => {
  it("formats km/h by default and m/s when toggled", () => {
    expect(formatSpeed(10, "kmh")).toBe("36.0 km/h");
    expect(formatSpeed(10, "mps")).toBe("10.0 m/s");
    expect(formatSpeed(0, "kmh")).toBe("0.0 km/h");
    expect(displayGroundSpeedMps(0.1, false, true)).toBe(0);
    expect(displayGroundSpeedMps(4.5, false, false)).toBe(4.5);
    expect(displayGroundSpeedMps(0.2, true, false)).toBe(0.2);
    expect(displayGroundSpeedMps(0.4, true, false)).toBe(0.4);
    expect(displayHomeHeightM(13, true)).toBe(13);
  });

  it("keeps home height and distance at zero on the pad", () => {
    expect(displayHomeHeightM(-2.3, false)).toBe(0);
    expect(displayHomeHeightM(-0.1, true)).toBe(0);
    expect(displayHomeHeightM(-1.9, true, 0)).toBe(-1.9);
    expect(displayHomeHeightM(-1.9, true, -1.9)).toBe(-1.9);
    expect(displayHomeHeightM(-0.05, true, -1.9)).toBe(0);
    expect(displayHomeHeightM(20, true)).toBe(20);
    expect(displayHomeDistanceM(0.3)).toBe(0);
    expect(formatHomeDistanceM(displayHomeDistanceM(0.3))).toBe("D 0.0m");
  });

  it("estimates remaining flight time from pack capacity and current", () => {
    expect(remainingFlightSeconds(1, 9, 2000, 0.9)).toBeCloseTo(720, 5);
    expect(remainingFlightSeconds(0.5, 6.63, 2000, 0.9)).toBeCloseTo(488.7, 0);
  });

  it("reads a full disarmed DJI FPV pack as about 16 minutes of hover", () => {
    const catalog = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../public/data/aircraft.json"), "utf8")) as {
      aircraft: Array<{
        id: string;
        derived?: { hoverCalibration?: { hoverElectricalPowerW?: number } };
        specs?: { battery?: { nominalVoltageV?: number } };
        physics: { battery: { capacityMah: number; usableFraction: number } };
      }>;
    };
    const craft = catalog.aircraft.find((item) => item.id === "dji-fpv");
    expect(craft).toBeTruthy();
    const hoverA = catalogHoverCurrentA(craft!.derived!.hoverCalibration!.hoverElectricalPowerW!, craft!.specs!.battery!.nominalVoltageV!);
    const enduranceS = hoverEnduranceSeconds(craft!.physics.battery.capacityMah, craft!.physics.battery.usableFraction, hoverA);
    const filter = new HoverCurrentFilter();
    const disarmedA = filter.sample(0, 0.1, hoverA, false);
    const seconds = remainingFlightSeconds(1, disarmedA, craft!.physics.battery.capacityMah, craft!.physics.battery.usableFraction);
    expect(formatFlightTime(seconds) >= "16'00\"" && formatFlightTime(seconds) <= "16'20\"").toBe(true);
    expect(seconds).toBeLessThanOrEqual(enduranceS + 1e-6);
    expect(seconds).toBeGreaterThanOrEqual(16 * 60);
    expect(seconds).toBeLessThanOrEqual(16 * 60 + 20);

    let previousRemaining = remainingFlightSeconds(1, hoverA, craft!.physics.battery.capacityMah, craft!.physics.battery.usableFraction);
    let flightSoc = 1;
    for (const currentA of [hoverA, 40, hoverA]) {
      for (let step = 0; step < 12; step++) {
        flightSoc -= 0.001;
        const next = remainingFlightSeconds(flightSoc, hoverA, craft!.physics.battery.capacityMah, craft!.physics.battery.usableFraction);
        expect(next).toBeLessThanOrEqual(previousRemaining);
        previousRemaining = next;
        void currentA;
      }
    }

    let previous = seconds;
    let packSoc = 1;
    for (let step = 0; step < 30; step++) {
      packSoc -= 0.01;
      const draw = filter.sample(hoverA, 1, hoverA, true);
      const next = remainingFlightSeconds(packSoc, draw, craft!.physics.battery.capacityMah, craft!.physics.battery.usableFraction);
      expect(next).toBeLessThan(previous);
      expect(next).toBeLessThanOrEqual(enduranceS + 1e-6);
      previous = next;
    }
  });

  it("covers every character the analog OSD can emit", () => {
    const samples = [
      formatFlightTime(16 * 60 + 17),
      formatSpeed(0, "kmh"),
      formatSpeed(3.4, "mps"),
      formatAltitudeM(-1.2),
      formatAltitudeM(12.6),
      formatHomeDistanceM(0),
      formatHomeDistanceM(1250),
      formatBatteryPercent(1),
      formatVoltage(25.2),
      formatBitrateMbps(49.6),
      formatLatencyMs(28),
      "REC",
      "20 ||||",
      "^H",
      ">H",
      "vH",
      "<H",
      "+",
      "N",
      "S",
      "M",
    ];
    for (const prompt of [
      resolvePromptForCharset({ armed: false, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false }),
      resolvePromptForCharset({ armed: false, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: "THROTTLE", rth: false, rthCancelHint: null, failsafeHover: false }),
      resolvePromptForCharset({ armed: false, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: "BIND AXES", rth: false, rthCancelHint: null, failsafeHover: false }),
      resolvePromptForCharset({ armed: true, crashed: false, crashHint: null, signalLost: true, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false }),
      resolvePromptForCharset({ armed: true, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: true, rthCancelHint: null, failsafeHover: false }),
      resolvePromptForCharset({ armed: true, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "low", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false }),
      resolvePromptForCharset({ armed: true, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "critical", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false }),
      resolvePromptForCharset({ armed: false, crashed: true, crashHint: "CRASH", signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false }),
      resolvePromptForCharset({ armed: false, crashed: true, crashHint: "CRASH: TIP-OVER", signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false }),
      resolvePromptForCharset({ armed: false, crashed: true, crashHint: "CRASH: WATER", signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false }),
      resolvePromptForCharset({ armed: true, crashed: false, crashHint: null, signalLost: false, weakSignal: true, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false }),
      resolvePromptForCharset({ armed: true, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: true, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false }),
      resolvePromptForCharset({ armed: true, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: "RTH - PRESS G TO CANCEL", failsafeHover: false }),
      resolvePromptForCharset({ armed: true, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: "Leaving the Malecón area", rth: false, rthCancelHint: null, failsafeHover: false }),
    ]) {
      samples.push((prompt?.text ?? "").toUpperCase());
    }
    const missing = new Set<string>();
    for (const text of samples) {
      for (const ch of text) {
        if (!analogGlyphMask(ch) || (!analogGlyphHasInk(ch) && ch !== " ")) missing.add(ch);
      }
    }
    expect([...missing], `charset has ${analogCharset().join("")}`).toEqual([]);
    expect(analogGlyphHasInk('"')).toBe(true);
    expect(formatFlightTime(16 * 60 + 17).endsWith('"')).toBe(true);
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
      armed: false, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false,
    })?.text).toBe("Motors locked");
    expect(resolvePrompt({
      armed: true, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "low", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false,
    })?.text).toBe("Aircraft battery low");
    expect(resolvePrompt({
      armed: true, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "critical", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false,
    })?.tone).toBe("critical");
    expect(resolvePrompt({
      armed: false, crashed: true, crashHint: "CRASH: WATER", signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false,
    })?.text).toBe("Aircraft crashed in water");
    expect(resolvePrompt({
      armed: false, crashed: true, crashHint: "CRASH: TIP-OVER", signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false,
    })?.text).toBe("Aircraft tipped over");
    expect(resolvePrompt({
      armed: false, crashed: true, crashHint: "CRASH", signalLost: false, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false,
    })?.text).toBe("Aircraft crashed");
    expect(resolvePrompt({
      armed: true, crashed: false, crashHint: null, signalLost: true, weakSignal: false, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false,
    })?.text).toBe("Signal lost");
    expect(resolvePrompt({
      armed: true, crashed: false, crashHint: null, signalLost: false, weakSignal: true, controllerDisconnected: false, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false,
    })?.text).toBe("Weak signal");
    expect(resolvePrompt({
      armed: true, crashed: false, crashHint: null, signalLost: false, weakSignal: false, controllerDisconnected: true, batteryBand: "ok", armHint: null, rth: false, rthCancelHint: null, failsafeHover: false,
    })?.text).toBe("Controller disconnected");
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
    expect(simulateLink(12, 1600, false, { bars: 2, quality: 0.3, lost: false }).signalBars).toBe(2);
    expect(simulateLink(12, 10, false, { bars: 4, quality: 1, lost: false }).signalBars).toBe(4);
  });
});
