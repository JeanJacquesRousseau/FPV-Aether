import { describe, expect, it } from "vitest";
import { djifpvSummary } from "./djifpvSuite";

describe("DJI FPV slice conformance", () => {
  it("passes all 88 ISA and Malecon checks", () => {
    expect(djifpvSummary.failed).toBe(0);
    expect(djifpvSummary.passed).toBe(88);
  }, 600_000);
});
