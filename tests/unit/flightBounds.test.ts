import { describe, expect, it } from "vitest";
import { applyFlightBounds } from "../../src/release/bounds";
import { RELEASE_PROFILE } from "../../src/release/profile";

const box = RELEASE_PROFILE.bounds.playable;

describe("Malecón flight bounds", () => {
  it("warns 150 m before the edge and keeps flying", () => {
    const result = applyFlightBounds(
      { x: box.minNorth + 100, y: 0, z: -20 },
      { x: -4, y: 0, z: 0 },
    );
    expect(result.clamped).toBe(false);
    expect(result.warning).toBe("Leaving the Malecón area");
    expect(result.position.x).toBe(box.minNorth + 100);
    expect(result.velocity.x).toBe(-4);
  });

  it("holds and slides at each hard edge without reversing the inward velocity", () => {
    const west = applyFlightBounds({ x: box.minNorth - 5, y: 10, z: -12 }, { x: -8, y: 3, z: 0 });
    expect(west.clamped).toBe(true);
    expect(west.position.x).toBe(box.minNorth);
    expect(west.velocity.x).toBe(0);
    expect(west.velocity.y).toBe(3);
    expect(west.warning).toBe("Map boundary");

    const east = applyFlightBounds({ x: 0, y: box.maxEast + 2, z: -12 }, { x: 1, y: 6, z: 0 });
    expect(east.position.y).toBe(box.maxEast);
    expect(east.velocity.y).toBe(0);
    expect(east.velocity.x).toBe(1);
  });

  it("clamps the ceiling and removes upward velocity", () => {
    const result = applyFlightBounds({ x: 0, y: 0, z: -(box.ceilingM + 4) }, { x: 0, y: 0, z: -3 });
    expect(result.clamped).toBe(true);
    expect(result.position.z).toBe(-box.ceilingM);
    expect(result.velocity.z).toBe(0);
  });

  it("keeps the backdrop ring larger than the playable box", () => {
    const ring = RELEASE_PROFILE.bounds.backdrop;
    expect(ring.minNorth).toBeLessThan(box.minNorth);
    expect(ring.maxNorth).toBeGreaterThan(box.maxNorth);
    expect(ring.minEast).toBeLessThan(box.minEast);
    expect(ring.maxEast).toBeGreaterThan(box.maxEast);
    expect(ring).toEqual({ minNorth: -5600, maxNorth: 3000, minEast: -3600, maxEast: 3600 });
    expect(box).toMatchObject({
      minNorth: -2341,
      maxNorth: 1900,
      minEast: -1900,
      maxEast: 3000,
      ceilingM: 300,
      softMarginM: 150,
    });
  });
});
