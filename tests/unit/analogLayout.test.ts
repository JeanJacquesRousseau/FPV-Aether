import { describe, expect, it } from "vitest";
import { analogCanvasSize, analogSlotsCollide, planAnalogLayout } from "../../src/ui/osd/analogLayout";

const sample = {
  mode: "N",
  speed: "0.0 km/h",
  alt: "H 0.0m",
  homeDist: "D 0.0m",
  battery: "100%",
  voltage: "25.2V",
  timer: "99'53\"",
  gps: "20",
  signalBars: 4,
  bitrate: "49.6Mbps",
  latency: "28ms",
  rec: true,
  prompt: null,
  armed: true,
  arrow: "^",
};

describe("analog character grid", () => {
  it("uses PAL 30x16 on a small frame and HD 50x18 when the frame is wide", () => {
    expect(analogCanvasSize(693)).toEqual({ cols: 30, rows: 16 });
    expect(analogCanvasSize(1920)).toEqual({ cols: 50, rows: 18 });
  });

  it("keeps a blank column between bottom-row fields on both canvases", () => {
    for (const width of [693, 1920]) {
      const grid = analogCanvasSize(width);
      const slots = planAnalogLayout({
        ...sample,
        cols: grid.cols,
        rows: grid.rows,
        showLinkStats: grid.cols >= 50,
      });
      expect(analogSlotsCollide(slots), `${grid.cols} col`).toEqual([]);
      const home = slots.find((slot) => slot.id === "analog-home");
      const timer = slots.find((slot) => slot.id === "analog-timer");
      const battery = slots.find((slot) => slot.id === "analog-battery");
      expect(home && timer && timer.col - (home.col + home.text.length)).toBeGreaterThanOrEqual(1);
      expect(timer && battery && battery.col - (timer.col + timer.text.length)).toBeGreaterThanOrEqual(1);
    }
  });

  it("drops bitrate and latency on the 30-column canvas", () => {
    const slots = planAnalogLayout({ ...sample, cols: 30, rows: 16, showLinkStats: false });
    expect(slots.some((slot) => slot.id === "analog-bitrate")).toBe(false);
  });
});
