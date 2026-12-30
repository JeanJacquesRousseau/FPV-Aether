import { describe, expect, it } from "vitest";
import { qToEuler, rad2deg } from "../../src/physics/ref/math";
import { inp, loadCatalogCraft, newSim, run } from "./physics/helpers";

const craft = loadCatalogCraft("dji-fpv");

const ENVELOPE = {
  normal: { horizontal: 15, ascent: 8, descent: 7, tiltDeg: 25 },
  sport: { horizontal: 27, ascent: 15.3, descent: 10.1, tiltDeg: 45 },
} as const;

function within3Percent(actual: number, spec: number): void {
  expect(Math.abs(actual / spec - 1)).toBeLessThanOrEqual(0.03);
}

function fly(mode: "normal" | "sport", input: { pitch?: number; roll?: number; throttle: number }) {
  const sim = newSim(craft, mode);
  sim.battery.infinite = true;
  run(sim, 2, () => inp({ throttle: 0.5 }));
  run(sim, 12, () => inp(input));
  const euler = qToEuler(sim.body.s.q);
  return {
    horizontal: Math.hypot(sim.body.s.v.x, sim.body.s.v.y),
    ascent: -sim.body.s.v.z,
    descent: sim.body.s.v.z,
    tiltDeg: Math.hypot(rad2deg(euler.roll), rad2deg(euler.pitch)),
  };
}

describe("DJI FPV Normal and Sport envelope", () => {
  for (const mode of ["normal", "sport"] as const) {
    const spec = ENVELOPE[mode];

    it(`${mode} holds full roll at the horizontal speed limit`, () => {
      const flown = fly(mode, { roll: 1, throttle: 0.5 });
      within3Percent(flown.horizontal, spec.horizontal);
      expect(flown.tiltDeg).toBeLessThanOrEqual(spec.tiltDeg * 1.03);
    });

    it(`${mode} holds full pitch at the horizontal speed limit`, () => {
      const flown = fly(mode, { pitch: 1, throttle: 0.5 });
      within3Percent(flown.horizontal, spec.horizontal);
      expect(flown.tiltDeg).toBeLessThanOrEqual(spec.tiltDeg * 1.03);
    });

    it(`${mode} holds full throttle at the ascent limit`, () => {
      const flown = fly(mode, { throttle: 1 });
      within3Percent(flown.ascent, spec.ascent);
    });

    it(`${mode} holds zero throttle at the descent limit`, () => {
      const flown = fly(mode, { throttle: 0 });
      within3Percent(flown.descent, spec.descent);
    });
  }
});
