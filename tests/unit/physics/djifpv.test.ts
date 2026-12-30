import { describe, expect, it } from "vitest";
import { djifpvSummary } from "./djifpvSuite";

describe("DJI FPV slice conformance", () => {
  it("passes all 57 ISA and Malecon checks", () => {
    expect(djifpvSummary.failed).toBe(0);
    expect(djifpvSummary.passed).toBe(57);
  }, 600_000);
});
