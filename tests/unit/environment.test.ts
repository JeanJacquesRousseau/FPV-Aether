import { describe, expect, it } from "vitest";
import { CALM_AIR_DENSITY, CALM_ENVIRONMENT } from "../../src/environment/calm";

describe("calm environment", () => {
  it("defaults to calm ISA sea-level air", () => {
    const sample = CALM_ENVIRONMENT.sample(1.5, { x: 10, y: 2, z: -4 });
    expect(CALM_AIR_DENSITY).toBe(1.225);
    expect(sample.density).toBe(1.225);
    expect(sample.windNed).toEqual({ x: 0, y: 0, z: 0 });
    expect(sample.temperatureK).toBe(288.15);
    expect(sample.densityRatio).toBe(1);
    expect(sample.precipitation?.dragMultiplier).toBe(1);
    expect(sample.precipitation?.thrustMultiplier).toBe(1);
  });
});
