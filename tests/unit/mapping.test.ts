import { beforeEach, describe, expect, it } from "vitest";
import { applyDeadzone, processAxis, throttleFromAxis } from "../../src/input/mapping";
import { betaflightRateDeg } from "../../src/physics/rates";
import { resetInputState } from "../../src/input/bindings";

beforeEach(() => resetInputState());

describe("input mapping", () => {
  it("maps center-zero throttle from a centering stick", () => {
    expect(throttleFromAxis(0, "center-zero")).toBe(0);
    expect(throttleFromAxis(1, "center-zero")).toBe(1);
    expect(throttleFromAxis(-1, "center-zero")).toBe(0);
  });

  it("maps full stick range onto 0-100%", () => {
    expect(throttleFromAxis(-1, "full-range")).toBe(0);
    expect(throttleFromAxis(0, "full-range")).toBe(0.5);
    expect(throttleFromAxis(1, "full-range")).toBe(1);
  });

  it("maps center to hover", () => {
    expect(throttleFromAxis(0, "center-hover")).toBe(0.5);
    expect(throttleFromAxis(1, "center-hover")).toBe(1);
    expect(throttleFromAxis(-1, "center-hover")).toBe(0);
  });

  it("zeros values inside the deadzone", () => {
    expect(applyDeadzone(0.04, 0.06)).toBe(0);
    expect(applyDeadzone(1, 0.06)).toBeCloseTo(1);
  });

  it("inverts and calibrates an axis", () => {
    const value = processAxis(
      -1,
      { min: -1, center: 0, max: 1 },
      { deadzone: 0, expo: 0, invert: true },
    );
    expect(value).toBe(1);
  });
});

describe("betaflight rates", () => {
  it("is zero at center and increases with stick deflection", () => {
    const rates = { rcRate: 1, superRate: 0.7, expo: 0 };
    expect(betaflightRateDeg(0, rates)).toBe(0);
    expect(betaflightRateDeg(1, rates)).toBeGreaterThan(betaflightRateDeg(0.5, rates));
    expect(betaflightRateDeg(-1, rates)).toBeLessThan(0);
  });
});
