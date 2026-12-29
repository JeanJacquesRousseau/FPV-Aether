import { describe, expect, it } from "vitest";
import * as E from "../../src/environment/index";
import * as R from "../../src/render/environment/renderCoordinates";

const pos = { x: 0, y: 0, z: -10 };
const vel = { x: 0, y: 0, z: 0 };

describe("environment owner core", () => {
  it("matches ISA sea-level density and calm wind", () => {
    const calm = new E.EnvironmentModel();
    expect(calm.airDensity(0)).toBe(1.225);
    expect(new E.NedEnvironmentAdapter(new E.EnvironmentModel()).sample(0, { x: 0, y: 0, z: 0 }).density).toBe(1.225);
    const out = E.createEnvironmentSample();
    calm.sampleInto(pos, out);
    expect(out.windNed).toEqual({ x: 0, y: 0, z: 0 });
  });

  it("keeps every preset finite across a day", () => {
    const presets = E.createPresets();
    const out = E.createEnvironmentSample();
    for (const preset of presets) {
      for (let hour = 0; hour <= 24; hour += 0.5) {
        const model = new E.EnvironmentModel(E.resolvePreset(preset, hour, 30), undefined, 42);
        model.step(pos, vel, 0.002);
        model.sampleInto(pos, out);
        expect([out.windNed.x, out.windNed.y, out.windNed.z, out.density].every(Number.isFinite)).toBe(true);
      }
    }
  });

  it("replays identical wind for the same seed and diverges for another seed", () => {
    const cfg = structuredClone(E.createPresets().find((item) => item.id === "windy")!.config);
    const a = new E.EnvironmentModel(cfg, undefined, 7);
    const b = new E.EnvironmentModel(cfg, undefined, 7);
    const c = new E.EnvironmentModel(cfg, undefined, 8);
    const oa = E.createEnvironmentSample();
    const ob = E.createEnvironmentSample();
    const oc = E.createEnvironmentSample();
    let different = false;
    for (let i = 0; i < 2000; i++) {
      a.step(pos, vel, 0.002);
      b.step(pos, vel, 0.002);
      c.step(pos, vel, 0.002);
      a.sampleInto(pos, oa);
      b.sampleInto(pos, ob);
      c.sampleInto(pos, oc);
      expect(oa.windNed).toEqual(ob.windNed);
      if (oa.windNed.x !== oc.windNed.x) different = true;
    }
    expect(different).toBe(true);
  });

  it("converts meteorological wind into NED and renderer axes", () => {
    const dirs: Array<[number, number, number]> = [[0, -5, 0], [90, 0, -5], [180, 5, 0], [270, 0, 5]];
    for (const [from, north, east] of dirs) {
      const config = E.createCalmConfig();
      config.wind.speed10Mps = 5;
      config.wind.gust10Mps = 5;
      config.wind.fromDeg = from;
      const sample = new E.NedEnvironmentAdapter(new E.EnvironmentModel(config)).sample(0, pos);
      expect(sample.windNed.x).toBeCloseTo(north, 12);
      expect(sample.windNed.y).toBeCloseTo(east, 12);
      expect(sample.windNed.z).toBe(0);
      const rendered = R.nedToRender(sample.windNed);
      expect(rendered.x).toBe(sample.windNed.y);
      expect(rendered.y).toBe(-sample.windNed.z);
      expect(rendered.z).toBe(-sample.windNed.x);
    }
  });

  it("computes solar position from the map time zone", () => {
    const montreal = E.ENVIRONMENT_LOCATIONS.montreal;
    const morning = E.solarPosition(montreal, E.localTimeToUtc("2026-06-21", 8, montreal.timeZone));
    const evening = E.solarPosition(montreal, E.localTimeToUtc("2026-06-21", 17, montreal.timeZone));
    expect(morning.directionNed.y).toBeGreaterThan(0);
    expect(evening.directionNed.y).toBeLessThan(0);
    expect(new Date(E.localTimeToUtc("2026-01-15", 12, "America/Toronto")).toISOString()).toBe("2026-01-15T17:00:00.000Z");
  });
});
