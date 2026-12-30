import { describe, expect, it } from "vitest";
import { applyFlightBounds } from "../../src/release/bounds";
import { RELEASE_PROFILE } from "../../src/release/profile";
import { resolvePrompt } from "../../src/ui/osd/prompts";

const box = RELEASE_PROFILE.bounds.playable;

function promptAt(north: number, east: number) {
  const warning = applyFlightBounds({ x: north, y: east, z: -20 }, { x: 0, y: 0, z: 0 }).warning;
  return resolvePrompt({
    armed: true,
    crashed: false,
    crashHint: null,
    signalLost: false,
    batteryBand: "ok",
    armHint: warning,
    rth: false,
  });
}

describe("Malecón boundary OSD prompt", () => {
  it("shows Leaving the Malecón area inside the 150 m band and hides it outside", () => {
    const inside = promptAt(box.maxNorth - 80, 0);
    expect(inside?.text).toBe("Leaving the Malecón area");
    expect(inside?.tone).toBe("warn");

    const outside = promptAt(box.maxNorth - box.softMarginM - 20, 0);
    expect(outside).toBeNull();

    const backIn = promptAt(0, 0);
    expect(backIn).toBeNull();
  });

  it("lets signal lost and failsafe RTH outrank the boundary warning", () => {
    const warning = "Leaving the Malecón area";
    expect(resolvePrompt({
      armed: true,
      crashed: false,
      crashHint: null,
      signalLost: true,
      batteryBand: "ok",
      armHint: warning,
      rth: false,
    })?.text).toBe("Signal lost");
    expect(resolvePrompt({
      armed: true,
      crashed: false,
      crashHint: null,
      signalLost: true,
      failsafeRth: true,
      batteryBand: "ok",
      armHint: warning,
      rth: false,
    })?.text).toBe("Failsafe RTH");
  });
});
