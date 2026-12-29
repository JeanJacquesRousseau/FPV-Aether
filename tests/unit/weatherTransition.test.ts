import { describe, expect, it } from "vitest";
import { EnvironmentModel } from "../../src/environment/environment";
import { configForPreset } from "../../src/environment/presetsUi";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";

const location = ENVIRONMENT_LOCATIONS["test-field"];
const pos = { x: 0, y: 0, z: -10 };

function series(): number[] {
  const calm = configForPreset("calm", location);
  const windy = configForPreset("windy", location);
  windy.wind.turbulenceEnabled = false;
  windy.wind.gust10Mps = windy.wind.speed10Mps;
  const model = new EnvironmentModel(calm, undefined, 7);
  const speeds: number[] = [];
  for (let i = 1; i <= 2; i++) {
    const sample = model.sample(i * 0.001, pos);
    speeds.push(Math.hypot(sample.windNed.x, sample.windNed.y, sample.windNed.z));
  }
  model.setConfig(windy, { transitionS: 3 });
  for (let i = 3; i <= 3002; i++) {
    const sample = model.sample(i * 0.001, pos);
    speeds.push(Math.hypot(sample.windNed.x, sample.windNed.y, sample.windNed.z));
  }
  return speeds;
}

describe("weather transition", () => {
  it("ramps wind monotonically and reaches the target at 3.000 s", () => {
    const speeds = series();
    for (let i = 1; i < speeds.length; i++) expect(speeds[i]!).toBeGreaterThanOrEqual(speeds[i - 1]! - 1e-12);
    const target = configForPreset("windy", location);
    const model = new EnvironmentModel(configForPreset("calm", location), undefined, 7);
    model.sample(0.002, pos);
    model.setConfig({ ...target, wind: { ...target.wind, turbulenceEnabled: false, gust10Mps: target.wind.speed10Mps } }, { transitionS: 3 });
    for (let i = 3; i <= 3002; i++) model.sample(i * 0.001, pos);
    const atEnd = model.sample(3.002, pos);
    expect(model.state.timeS).toBeCloseTo(3.002, 9);
    expect(model.state.config.wind.speed10Mps).toBe(target.wind.speed10Mps);
    expect(Math.hypot(atEnd.windNed.x, atEnd.windNed.y)).toBeGreaterThan(1);
    expect(series()).toEqual(speeds);
  });
});
