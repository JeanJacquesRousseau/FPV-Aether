import { describe, expect, it } from "vitest";
import type { CollisionHit, CollisionWorld, Vec3 } from "../../src/physics/types";
import { LinkQualityTracker, barsFromDistance, losQuality } from "../../src/link/linkModel";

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
  it("keeps CE connected at 6 km and drops CE at 8 km while FCC stays up", () => {
    expect(barsFromDistance(6000, "CE")).toBeGreaterThanOrEqual(1);
    expect(barsFromDistance(6010, "CE")).toBe(0);
    expect(barsFromDistance(8000, "CE")).toBe(0);
    expect(barsFromDistance(8000, "FCC")).toBeGreaterThanOrEqual(1);
    expect(losQuality(100, "CE")).toBeGreaterThan(losQuality(4000, "CE"));
  });

  it("degrades video earlier than RC and stays deterministic", () => {
    expect(barsFromDistance(2000, "CE", true)).toBeLessThanOrEqual(barsFromDistance(2000, "CE", false));
    const home = { x: 0, y: 0, z: -2 };
    const craft = { x: 80, y: 0, z: -20 };
    const a = new LinkQualityTracker().step({ craft, home, region: "CE", world: wallWorld(), dt: 0.2 });
    const b = new LinkQualityTracker().step({ craft, home, region: "CE", world: wallWorld(), dt: 0.2 });
    expect(a).toEqual(b);
    expect(a.obstructions).toBeGreaterThan(0);
  });

  it("returns finite values for invalid distances", () => {
    const tracker = new LinkQualityTracker();
    const sample = tracker.step({
      craft: { x: Number.NaN, y: 0, z: 0 },
      home: { x: 0, y: 0, z: 0 },
      region: "CE",
      dt: 0,
      forcedQuality: 1,
    });
    expect(Number.isFinite(sample.quality)).toBe(true);
    expect(sample.bars).toBeGreaterThanOrEqual(0);
    expect(sample.bars).toBeLessThanOrEqual(4);
  });
});
