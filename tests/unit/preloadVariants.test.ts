import { describe, expect, it } from "vitest";
import { preloadMaterialVariants } from "../../src/preload/runPreload";

describe("preload material variants", () => {
  it("compiles shadow programs only for tiers that draw shadows", () => {
    expect(preloadMaterialVariants("low")).toEqual([{ shadows: false, shadowMapSize: 0, cameras: ["fpv", "chase"] }]);
    expect(preloadMaterialVariants("medium").map((item) => item.shadowMapSize)).toEqual([0, 1024]);
    expect(preloadMaterialVariants("high").map((item) => item.shadowMapSize)).toEqual([0, 2048]);
  });
});
