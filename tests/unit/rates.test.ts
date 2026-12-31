import { describe, expect, it } from "vitest";
import { actualRateDeg, axisRateDeg, betaflightRateDeg } from "../../src/physics/rates";

describe("betaflight rates", () => {
  it("is zero at center and increases with stick deflection", () => {
    const rates = { rcRate: 1, superRate: 0.7, expo: 0 };
    expect(betaflightRateDeg(0, rates)).toBe(0);
    expect(betaflightRateDeg(1, rates)).toBeGreaterThan(betaflightRateDeg(0.5, rates));
    expect(betaflightRateDeg(-1, rates)).toBeLessThan(0);
  });
});

describe("Actual rates", () => {
  it("matches Betaflight Actual curve values for catalog CLI numbers", () => {
    // generic-5-freestyle: center 70, max 670, expo 0
    expect(actualRateDeg(0, 7, 67, 0)).toBe(0);
    expect(actualRateDeg(1, 7, 67, 0)).toBeCloseTo(670, 6);
    expect(actualRateDeg(-1, 7, 67, 0)).toBeCloseTo(-670, 6);
    expect(actualRateDeg(0.5, 7, 67, 0)).toBeCloseTo(185, 6);

    // iFlight Nazgul: center 200, max 670, expo 0
    expect(actualRateDeg(1, 20, 67, 0)).toBeCloseTo(670, 6);
    expect(actualRateDeg(0.5, 20, 67, 0)).toBeCloseTo(217.5, 6);

    // DJI Avata 2 simulation rates: center 200, max 600, expo 20
    expect(actualRateDeg(1, 20, 60, 20)).toBeCloseTo(600, 6);
    const half = actualRateDeg(0.5, 20, 60, 20);
    expect(half).toBeGreaterThan(100);
    expect(half).toBeLessThan(200);

    // EMAX Hawk Apex yaw: center 200, max 600, expo 0
    expect(actualRateDeg(1, 20, 60, 0)).toBeCloseTo(600, 6);
  });

  it("selects Actual or Betaflight curves from the catalog rates type", () => {
    const actual = {
      type: "actual" as const,
      rcRate: [7, 7, 7] as [number, number, number],
      superRate: [67, 67, 50] as [number, number, number],
      expo: [0, 0, 0] as [number, number, number],
    };
    expect(axisRateDeg(1, actual, 0)).toBeCloseTo(670, 6);
    expect(axisRateDeg(1, actual, 2)).toBeCloseTo(500, 6);

    const betaflight = {
      type: "betaflight" as const,
      rcRate: [100, 100, 100] as [number, number, number],
      superRate: [70, 70, 70] as [number, number, number],
      expo: [0, 0, 0] as [number, number, number],
    };
    // Catalog stores configurator units; Rates divides by 100 once.
    expect(axisRateDeg(1, betaflight, 0)).toBeCloseTo(betaflightRateDeg(1, { rcRate: 1, superRate: 0.7, expo: 0 }), 6);
    expect(axisRateDeg(0.5, betaflight, 0)).toBeCloseTo(153.8462, 3);
  });
});
