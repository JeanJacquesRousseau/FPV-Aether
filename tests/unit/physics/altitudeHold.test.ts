import { describe, expect, it } from "vitest";
import { altitudeHoldThrottle, hoverThrottle, inp, newSim, P5 } from "./helpers";

describe("P-BAT-03 altitude hold", () => {
  it("climbs when the altitude target steps up", () => {
    const hover = hoverThrottle(P5);
    const sim = newSim(P5, "acro");
    sim.battery.infinite = true;
    sim.body.s.p.z = -10;
    const startAlt = -sim.body.s.p.z;
    const target = startAlt + 2;
    for (let i = 0; i < 3000; i++) {
      sim.step(inp({ throttle: altitudeHoldThrottle(sim, target, hover) }));
    }
    const endAlt = -sim.body.s.p.z;
    expect(endAlt).toBeGreaterThan(startAlt + 0.5);
  }, 30_000);

  it("takes kQ from the catalog entry", () => {
    const sim = newSim(P5, "acro");
    expect(sim.params.propulsion.kQ).toBe(P5.propulsion.kQ);
  });
});
