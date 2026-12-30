import { describe, expect, it } from "vitest";
import { analogCanvasSize, analogSlotsCollide, chooseAnalogGrid, planAnalogLayout } from "../../src/ui/osd/analogLayout";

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

  it("keeps analog glyphs at an integer scale of at least 2 when the frame allows", () => {
    expect(chooseAnalogGrid(1920, 1080).scale).toBeGreaterThanOrEqual(2);
    const small = chooseAnalogGrid(693, 390, 134);
    expect(small.scale).toBeGreaterThanOrEqual(2);
    expect(small.cols * (12 * small.scale + 1)).toBeLessThanOrEqual(693);
    expect(small.rows * (18 * small.scale + 1)).toBeLessThanOrEqual(390);
    const toolbar = chooseAnalogGrid(640, 360, 56);
    expect(toolbar.scale).toBeGreaterThanOrEqual(2);
    expect(toolbar.compact).toBe(true);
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
    const compact = planAnalogLayout({ ...sample, cols: 30, rows: 9, showLinkStats: true, compact: true });
    expect(analogSlotsCollide(compact)).toEqual([]);
    expect(compact.some((slot) => slot.id === "analog-bitrate")).toBe(false);
    const narrow = planAnalogLayout({ ...sample, cols: 24, rows: 6, showLinkStats: false, compact: true });
    expect(analogSlotsCollide(narrow)).toEqual([]);
  });

  it("drops bitrate and latency on the 30-column canvas", () => {
    const slots = planAnalogLayout({ ...sample, cols: 30, rows: 16, showLinkStats: false });
    expect(slots.some((slot) => slot.id === "analog-bitrate")).toBe(false);
  });

  it("keeps RC and video bars and a wrapped cancel prompt inside the 30-column grid", () => {
    const slots = planAnalogLayout({
      ...sample,
      cols: 30,
      rows: 16,
      showLinkStats: false,
      videoBars: 3,
      prompt: "PRESS TRI TO CANCEL RTH",
      promptTone: "warn",
      signalTone: "weak",
      videoTone: "critical",
    });
    expect(analogSlotsCollide(slots)).toEqual([]);
    const rc = slots.find((slot) => slot.id === "analog-rc");
    const video = slots.find((slot) => slot.id === "analog-video");
    const prompt = slots.find((slot) => slot.id === "analog-prompt");
    expect(rc?.text).toBe("R||||");
    expect(video?.text).toBe("V|||");
    expect(rc && rc.col + rc.text.length).toBeLessThanOrEqual(30);
    expect(video && video.col + video.text.length).toBeLessThanOrEqual(30);
    expect(prompt?.text.length).toBeGreaterThan(0);
    expect(prompt && prompt.col + prompt.text.length).toBeLessThanOrEqual(30);
    expect(rc?.tone).toBe("weak");
    expect(video?.tone).toBe("critical");
  });
});
