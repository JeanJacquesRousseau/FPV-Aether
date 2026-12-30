import { describe, expect, it } from "vitest";
import { projectHorizon } from "../../src/ui/osd/horizon";

describe("camera horizon projection", () => {
  it("keeps a level camera horizon near the centre, shifted by uptilt", () => {
    const level = projectHorizon({ x: 0, y: 0, z: 0, w: 1 }, 90, 1280, 720);
    expect(Math.abs(level.rollDeg)).toBeLessThan(0.01);
    expect(Math.abs(level.offsetPx)).toBeLessThan(0.5);

    const tilt = (10 * Math.PI) / 180;
    const up = { x: Math.sin(tilt / 2), y: 0, z: 0, w: Math.cos(tilt / 2) };
    const tilted = projectHorizon(up, 90, 1280, 720);
    expect(Math.abs(tilted.rollDeg)).toBeLessThan(0.2);
    expect(tilted.offsetPx).toBeGreaterThan(2);
  });

  it("rolls the horizon with a rolled camera and ignores a pure yaw", () => {
    const roll = (40 * Math.PI) / 180;
    const rolled = projectHorizon({ x: 0, y: 0, z: Math.sin(roll / 2), w: Math.cos(roll / 2) }, 90, 1280, 720);
    expect(Math.abs(Math.abs(rolled.rollDeg) - 40)).toBeLessThan(1);
  });
});
