import { describe, expect, it } from "vitest";
import type { CollisionHit, CollisionWorld, Vec3 } from "../../src/physics/types";
import { BarHysteresis, LinkQualityTracker, barsFromDistance, linkMargin, losQuality } from "../../src/link/linkModel";

function wallWorld(): CollisionWorld {
  return {
    queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
      if (20 > maxDistance) return null;
      return {
        point: { x: origin.x + direction.x * 20, y: origin.y + direction.y * 20, z: origin.z + direction.z * 20 },
        normal: { x: -1, y: 0, z: 0 },
        distance: 20,
        surface: "building",
      };
    },
  };
}

describe("link quality model", () => {
  it("drops to 0 bars at the published range and keeps bars==0 iff lost", () => {
    expect(barsFromDistance(5990, "CE")).toBeGreaterThanOrEqual(1);
    expect(barsFromDistance(6000, "CE")).toBe(0);
    expect(barsFromDistance(8000, "CE")).toBe(0);
    expect(barsFromDistance(9990, "FCC")).toBeGreaterThanOrEqual(1);
    expect(barsFromDistance(10000, "FCC")).toBe(0);
    expect(losQuality(100, "CE")).toBeGreaterThan(losQuality(4000, "CE"));

    const tracker = new LinkQualityTracker();
    const home = { x: 0, y: 0, z: -1.5 };
    for (const distance of [100, 2000, 4500, 5990, 6000, 6400, 8000]) {
      let sample = tracker.step({ craft: { x: distance, y: 0, z: -20 }, home, region: "CE", dt: 1.2 });
      for (let i = 0; i < 3; i++) {
        sample = tracker.step({ craft: { x: distance, y: 0, z: -20 }, home, region: "CE", dt: 1.2 });
      }
      expect(sample.bars === 0).toBe(sample.lost);
    }
  });

  it("holds a bar across a 20 s oscillation around one threshold", () => {
    const bars = new BarHysteresis();
    const edge = 0.75;
    let changes = 0;
    let previous = bars.bars;
    for (let t = 0; t < 20; t += 0.1) {
      const margin = edge + (Math.floor(t * 10) % 2 === 0 ? 0.004 : -0.004);
      const next = bars.step(margin, 0.1, false);
      if (next !== previous) changes += 1;
      previous = next;
    }
    expect(changes).toBeLessThanOrEqual(2);
  });

  it("degrades video earlier than RC and stays deterministic", () => {
    expect(barsFromDistance(2000, "CE", true)).toBeLessThanOrEqual(barsFromDistance(2000, "CE", false));
    const home = { x: 0, y: 0, z: -2 };
    const craft = { x: 80, y: 0, z: -20 };
    const a = new LinkQualityTracker().step({ craft, home, region: "CE", world: wallWorld(), dt: 1.2 });
    const b = new LinkQualityTracker().step({ craft, home, region: "CE", world: wallWorld(), dt: 1.2 });
    expect(a).toEqual(b);
    expect(a.obstructions).toBeGreaterThan(0);
  });

  it("keeps the last valid sample when a position is not finite", () => {
    const tracker = new LinkQualityTracker();
    const home = { x: 0, y: 0, z: -1.5 };
    const first = tracker.step({ craft: { x: 40, y: 0, z: -20 }, home, region: "CE", dt: 0 });
    const bad = tracker.step({
      craft: { x: Number.NaN, y: 0, z: 0 },
      home,
      region: "CE",
      dt: 0,
    });
    expect(bad.distanceM).toBe(first.distanceM);
    expect(Number.isFinite(bad.quality)).toBe(true);
    expect(linkMargin(Number.POSITIVE_INFINITY, "CE")).toBe(-1);
  });
});
