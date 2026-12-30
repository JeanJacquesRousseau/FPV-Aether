import { describe, expect, it } from "vitest";
import { homeArrowDeg, homeBearingDeg, horizontalDistanceM, wrap180 } from "../../src/ui/osd/homeArrow";

describe("home arrow bearing", () => {
  const home = { x: 0, y: 0, z: 0 };

  it("measures NED bearing clockwise from north", () => {
    expect(homeBearingDeg({ x: -10, y: 0, z: 0 }, home)).toBeCloseTo(0, 5);
    expect(homeBearingDeg({ x: 0, y: -10, z: 0 }, home)).toBeCloseTo(90, 5);
    expect(homeBearingDeg({ x: 10, y: 0, z: 0 }, home)).toBeCloseTo(180, 5);
    expect(homeBearingDeg({ x: 0, y: 10, z: 0 }, home)).toBeCloseTo(270, 5);
  });

  it("subtracts aircraft yaw, which is clockwise from north", () => {
    const eastOfHome = { x: 0, y: 20, z: 0 };
    // Aircraft east of home, facing north: home is west, arrow points left (-90).
    expect(homeArrowDeg(0, eastOfHome, home)).toBeCloseTo(-90, 5);
    // Facing east (yaw +90 deg): home is behind, arrow points back.
    expect(Math.abs(homeArrowDeg(Math.PI / 2, eastOfHome, home))).toBeCloseTo(180, 5);
    // Facing west: home is ahead.
    expect(homeArrowDeg(-Math.PI / 2, eastOfHome, home)).toBeCloseTo(0, 5);
  });

  it("returns zero when the aircraft is on the home point", () => {
    expect(homeArrowDeg(1.2, home, home)).toBe(0);
    expect(horizontalDistanceM({ x: 3, y: 4, z: -8 }, home)).toBeCloseTo(5, 6);
  });

  it("wraps relative angles into (-180, 180]", () => {
    expect(wrap180(190)).toBe(-170);
    expect(wrap180(-190)).toBe(170);
  });
});
