import { describe, expect, it } from "vitest";
import type { CollisionHit, CollisionWorld, Vec3 } from "../../src/physics/types";
import {
  DJI_FPV_RANGE_M,
  LinkQualityTracker,
  barsFromQuality,
  losQuality,
} from "../../src/sim/linkQuality";

function wallWorld(hitAtM: number): CollisionWorld {
  return {
    queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
      const distance = hitAtM;
      if (distance > maxDistance) return null;
      return {
        point: {
          x: origin.x + direction.x * distance,
          y: origin.y + direction.y * distance,
          z: origin.z + direction.z * distance,
        },
        normal: { x: -1, y: 0, z: 0 },
        distance,
        surface: "building",
      };
    },
  };
}

describe("link quality model", () => {
  it("holds a full CE link through 6 km and a full FCC link through 10 km", () => {
    expect(losQuality(6000, "CE")).toBe(1);
    expect(losQuality(5999, "CE")).toBe(1);
    expect(losQuality(10000, "FCC")).toBe(1);
    expect(losQuality(7000, "CE")).toBeLessThan(1);
    expect(losQuality(7000, "FCC")).toBe(1);
    expect(DJI_FPV_RANGE_M.CE).toBe(6000);
    expect(DJI_FPV_RANGE_M.FCC).toBe(10000);
  });

  it("drops quality with extra obstructions and stays deterministic", () => {
    const home = { x: 0, y: 0, z: -2 };
    const craft = { x: 80, y: 0, z: -20 };
    const clear = new LinkQualityTracker();
    const blocked = new LinkQualityTracker();
    const a = clear.step({ craft, home, region: "CE", world: null, dt: 0.05 });
    const b = blocked.step({ craft, home, region: "CE", world: wallWorld(20), dt: 0.05 });
    expect(a.quality).toBeGreaterThan(b.quality);
    expect(b.obstructions).toBeGreaterThan(0);
    const again = new LinkQualityTracker();
    const c = again.step({ craft, home, region: "CE", world: wallWorld(20), dt: 0.05 });
    expect(c).toEqual(b);
  });

  it("applies hysteresis so bars and the lost flag do not chatter", () => {
    expect(barsFromQuality(0.75, 5)).toBe(5);
    expect(barsFromQuality(0.71, 5)).toBe(4);
    expect(barsFromQuality(0.73, 4)).toBe(4);
    expect(barsFromQuality(0.79, 4)).toBe(5);

    const tracker = new LinkQualityTracker();
    const home = { x: 0, y: 0, z: 0 };
    const craft = { x: 10, y: 0, z: -10 };
    for (let i = 0; i < 20; i++) {
      tracker.step({ craft, home, region: "CE", dt: 0.05, forcedQuality: 0.02 });
    }
    expect(tracker.snapshot().lost).toBe(true);
    tracker.step({ craft, home, region: "CE", dt: 0.05, forcedQuality: 0.12 });
    expect(tracker.snapshot().lost).toBe(true);
    tracker.step({ craft, home, region: "CE", dt: 0.05, forcedQuality: 0.4 });
    expect(tracker.snapshot().lost).toBe(false);
  });

  it("keeps a Malecon-scale hop on a full CE link", () => {
    const tracker = new LinkQualityTracker();
    const sample = tracker.step({
      craft: { x: 2500, y: 0, z: -40 },
      home: { x: 0, y: 0, z: -2 },
      region: "CE",
      dt: 0.05,
    });
    expect(sample.quality).toBe(1);
    expect(sample.bars).toBe(5);
    expect(sample.lost).toBe(false);
  });
});
