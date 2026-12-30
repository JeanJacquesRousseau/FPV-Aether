import { describe, expect, it } from "vitest";
import { djifpvSummary } from "./djifpvSuite";

describe("DJI FPV slice conformance", () => {
  it("passes all 112 ISA and Malecon checks", () => {
    expect(djifpvSummary.failed).toBe(0);
    expect(djifpvSummary.passed).toBe(112);
  }, 600_000);
});
