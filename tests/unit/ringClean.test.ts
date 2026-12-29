import { describe, expect, it } from "vitest";
import { cleanBuildingRing, normalizeRingCcw } from "../../src/world/meshBuild";

describe("building ring cleaning", () => {
  it("drops the closing vertex, consecutive duplicates, and collinear points", () => {
    const ring: Array<[number, number]> = [
      [0, 0],
      [0, 0],
      [0, 5],
      [0, 10],
      [10, 10],
      [10, 0],
      [0, 0],
    ];
    expect(cleanBuildingRing(ring)).toEqual([
      [0, 0],
      [0, 10],
      [10, 10],
      [10, 0],
    ]);
    expect(normalizeRingCcw([...ring].reverse()).length).toBe(4);
  });
});
