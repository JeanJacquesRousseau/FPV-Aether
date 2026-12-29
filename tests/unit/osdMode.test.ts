import { describe, expect, it } from "vitest";
import { osdModeLabel } from "../../src/ui/osd";
import { flightModeLabel } from "../../src/ui/flightModes";

describe("OSD flight mode labels", () => {
  it("shows DJI Normal, Sport, and Manual", () => {
    expect(osdModeLabel(flightModeLabel("normal", "dji"))).toBe("NORMAL");
    expect(osdModeLabel(flightModeLabel("sport", "dji"))).toBe("SPORT");
    expect(osdModeLabel(flightModeLabel("acro", "dji"))).toBe("MANUAL");
  });
});
