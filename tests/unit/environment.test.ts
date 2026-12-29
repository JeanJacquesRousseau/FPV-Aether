import { describe, expect, it } from "vitest";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { EnvironmentModel } from "../../src/environment/environment";
import { configForPreset } from "../../src/environment/presetsUi";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";
import { particleCount, QUALITY_BUDGETS } from "../../src/environment/quality";
import { locationHints } from "../../src/environment/worldBridge";

describe("environment physics boundary", () => {
  it("defaults to calm air with zero wind", () => {
    const sample = CALM_ENVIRONMENT.sample(1.5, { x: 10, y: 2, z: -4 });
    expect(sample.windNed).toEqual({ x: 0, y: 0, z: 0 });
    expect(sample.density).toBe(1.225);
    expect(sample.temperatureK).toBe(288.15);
    expect(sample.pressurePa).toBe(101325);
  });

  it("returns the same wind for the same seed and time", () => {
    const config = configForPreset("windy", ENVIRONMENT_LOCATIONS["test-field"]);
    const a = new EnvironmentModel(config, undefined, 7);
    const b = new EnvironmentModel(config, undefined, 7);
    const pos = { x: 0, y: 0, z: -10 };
    for (let i = 0; i <= 250; i++) {
      const t = i * 0.001;
      const sa = a.sample(t, pos);
      const sb = b.sample(t, pos);
      expect(sa.windNed.x).toBe(sb.windNed.x);
      expect(sa.windNed.y).toBe(sb.windNed.y);
      expect(sa.windNed.z).toBe(sb.windNed.z);
      expect(sa.density).toBe(sb.density);
    }
  });

  it("changes the wind field when the preset changes", () => {
    const location = ENVIRONMENT_LOCATIONS["test-field"];
    const model = new EnvironmentModel(configForPreset("calm", location), undefined, 3);
    const pos = { x: 4, y: -2, z: -12 };
    const calm = model.sample(0, pos);
    expect(calm.windNed.x).toBe(0);
    expect(calm.windNed.y).toBe(0);
    model.setConfig(configForPreset("windy", location));
    const windy = model.sample(0, pos);
    expect(Math.hypot(windy.windNed.x, windy.windNed.y, windy.windNed.z)).toBeGreaterThan(1);
    model.setConfig(configForPreset("rain", location));
    const rain = model.sample(0.001, pos);
    expect(rain.precipitation.dragMultiplier).toBeGreaterThan(1);
    model.setConfig(configForPreset("snow", location));
    expect(model.state.config.id).toBe("snow");
    expect(model.state.config.precipitation.snowWaterMmH).toBeGreaterThan(0);
  });

  it("keeps the selected weather when a location falls back to the test field", () => {
    const requested = "cabarete";
    const selected = "rain";
    const hints = locationHints(requested, true);
    expect(hints.location.id).toBe("test-field");
    const config = configForPreset(selected, hints.location);
    expect(config.precipitation.rainMmH).toBeGreaterThan(0);
    expect(config.id).toBe("rain");
  });

  it("caps rain and snow particles by quality tier", () => {
    expect(particleCount("low", 20, 0)).toBeLessThanOrEqual(QUALITY_BUDGETS.low.rainParticles);
    expect(particleCount("medium", 20, 0)).toBeLessThanOrEqual(QUALITY_BUDGETS.medium.rainParticles);
    expect(particleCount("high", 0, 8)).toBeLessThanOrEqual(QUALITY_BUDGETS.high.snowParticles);
    expect(QUALITY_BUDGETS.low.rainParticles).toBe(2000);
    expect(QUALITY_BUDGETS.medium.snowParticles).toBe(12000);
    expect(QUALITY_BUDGETS.high.rainParticles).toBe(20000);
  });
});
