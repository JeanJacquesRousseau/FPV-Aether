import { describe, expect, it } from "vitest";
import { EnvironmentModel } from "../../src/environment/environment";
import { configForPreset } from "../../src/environment/presetsUi";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";

const location = ENVIRONMENT_LOCATIONS["test-field"];
const pos = { x: 0, y: 0, z: -10 };

function stillAir(presetId: string) {
  const config = configForPreset(presetId, location);
  config.wind.turbulenceEnabled = false;
  config.wind.gust10Mps = config.wind.speed10Mps;
  config.wind.convectiveSigmaMps = 0;
  return config;
}

function series(): number[] {
  const calm = stillAir("calm");
  const windy = stillAir("windy");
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
    for (let i = 1; i < speeds.length; i++) {
      expect(speeds[i]!).toBeGreaterThanOrEqual(speeds[i - 1]! - 1e-12);
      expect(Math.abs(speeds[i]! - speeds[i - 1]!)).toBeLessThanOrEqual(1);
    }
    const target = stillAir("windy");
    const model = new EnvironmentModel(stillAir("calm"), undefined, 7);
    model.sample(0.002, pos);
    model.setConfig(target, { transitionS: 3 });
    for (let i = 3; i <= 3002; i++) model.sample(i * 0.001, pos);
    const atEnd = model.sample(3.002, pos);
    expect(model.state.timeS).toBeCloseTo(3.002, 9);
    expect(model.state.config.wind.speed10Mps).toBe(target.wind.speed10Mps);
    expect(Math.hypot(atEnd.windNed.x, atEnd.windNed.y)).toBeGreaterThan(1);
    expect(series()).toEqual(speeds);
  });

  it("uses the agreed ramp curves on the physics clock", () => {
    const from = stillAir("calm");
    const to = stillAir("rain");
    to.wind.turbulenceEnabled = true;
    const model = new EnvironmentModel(from, undefined, 7);
    model.sample(0.001, pos);
    const start = model.sample(0.002, pos);
    model.setConfig(to, { transitionS: 3 });
    for (let i = 3; i <= 1502; i++) model.sample(i * 0.001, pos);
    const mid = model.state.config;
    const midSample = model.sample(1.502, pos);
    const smooth = 0.5;
    expect(mid.wind.speed10Mps).toBeCloseTo(from.wind.speed10Mps + (to.wind.speed10Mps - from.wind.speed10Mps) * smooth, 6);
    expect(mid.wind.gust10Mps).toBeCloseTo(from.wind.gust10Mps + (to.wind.gust10Mps - from.wind.gust10Mps) * smooth, 6);
    expect(mid.wind.turbulenceMultiplier).toBeCloseTo(to.wind.turbulenceMultiplier * smooth, 6);
    expect(mid.atmosphere.temperatureC).toBeCloseTo((from.atmosphere.temperatureC + to.atmosphere.temperatureC) / 2, 6);
    expect(mid.atmosphere.pressurePa).toBeCloseTo((from.atmosphere.pressurePa + to.atmosphere.pressurePa) / 2, 6);
    expect(mid.precipitation.rainMmH).toBeCloseTo(to.precipitation.rainMmH / 2, 6);
    expect(mid.visual.cloudCover).toBeCloseTo(from.visual.cloudCover + (to.visual.cloudCover - from.visual.cloudCover) * smooth, 6);
    const betaFrom = 1.9776 / from.visual.visibilityM;
    const betaTo = 1.9776 / to.visual.visibilityM;
    expect(1.9776 / mid.visual.visibilityM).toBeCloseTo((betaFrom + betaTo) / 2, 5);
    const endModel = new EnvironmentModel(from, undefined, 7);
    endModel.sample(0.001, pos);
    endModel.setConfig(to, { transitionS: 3 });
    for (let i = 2; i <= 3002; i++) endModel.sample(i * 0.001, pos);
    const end = endModel.sample(3.002, pos);
    expect(midSample.density).toBeCloseTo((start.density + end.density) / 2, 2);
    const quarterT = 0.25;
    const quarterSmooth = quarterT * quarterT * (3 - 2 * quarterT);
    const quarter = new EnvironmentModel(from, undefined, 7);
    quarter.sample(0.001, pos);
    quarter.setConfig(to, { transitionS: 3 });
    for (let i = 2; i <= 751; i++) quarter.sample(i * 0.001, pos);
    expect(quarter.state.config.wind.speed10Mps).toBeCloseTo(to.wind.speed10Mps * quarterSmooth, 3);
    expect(quarter.state.config.atmosphere.temperatureC).toBeCloseTo(
      from.atmosphere.temperatureC + (to.atmosphere.temperatureC - from.atmosphere.temperatureC) * quarterT,
      3,
    );
  });

  it("keeps turbulence filter state continuous across setConfig", () => {
    const windy = configForPreset("windy", location);
    const rain = configForPreset("rain", location);
    const model = new EnvironmentModel(windy, undefined, 11);
    for (let i = 1; i <= 400; i++) model.sample(i * 0.001, pos);
    const before = model.snapshot().turbulence.states.slice();
    model.setConfig(rain, { transitionS: 3 });
    expect(model.snapshot().turbulence.states).toEqual(before);
    model.sample(0.401, pos);
    expect(model.snapshot().turbulence.states).not.toEqual(before);
  });

  it("keeps surface wetness after precipitation stops", () => {
    const rain = stillAir("rain");
    rain.visual.initialWetness = 1;
    const model = new EnvironmentModel(rain, undefined, 3);
    model.reset(3);
    for (let i = 1; i <= 200; i++) model.sample(i * 0.001, pos);
    const wet = model.state.wetness;
    expect(wet).toBeGreaterThan(0.5);
    model.setConfig(stillAir("calm"), { transitionS: 3 });
    for (let i = 201; i <= 1700; i++) model.sample(i * 0.001, pos);
    expect(model.state.wetness).toBeGreaterThan(wet * 0.9);
  });
});
