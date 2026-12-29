import { describe, expect, it } from "vitest";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";

describe("placeholder environment", () => {
  it("defaults to calm air with zero wind", () => {
    expect(CALM_ENVIRONMENT.weatherPresetId).toBe("calm");
    expect(CALM_ENVIRONMENT.airDensityKgM3).toBe(1.225);
    expect(CALM_ENVIRONMENT.wind.sample({ x: 10, y: 2, z: -4 }, 1.5)).toEqual({ x: 0, y: 0, z: 0 });
  });
});
