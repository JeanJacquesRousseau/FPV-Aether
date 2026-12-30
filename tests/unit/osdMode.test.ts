import { describe, expect, it } from "vitest";
import { osdModeLabel } from "../../src/ui/osd";
import { flightModeLabel } from "../../src/ui/flightModes";

describe("OSD flight mode labels", () => {
  it("shows DJI N, S, and M", () => {
    expect(osdModeLabel("normal")).toBe("N");
    expect(osdModeLabel("sport")).toBe("S");
    expect(osdModeLabel("acro")).toBe("M");
    expect(flightModeLabel("acro", "dji")).toBe("Manual");
  });
});
