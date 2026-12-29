import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { CalibrationSession } from "../../src/input/calibration";
import { STANDARD_BINDINGS } from "../../src/input/bindings";
import type { RawGamepadSnapshot } from "../../src/input/types";

beforeEach(() => resetInputState());

function pad(axes: number[]): RawGamepadSnapshot {
  return {
    connected: true,
    id: "054c-09cc-Wireless Controller",
    mapping: "",
    axes,
    buttons: [false, false, false, false],
    timestamp: 1,
    index: 0,
  };
}

describe("F37 bind wizard prompts", () => {
  it("advances through yaw, throttle, roll, and pitch and then finishes", () => {
    const session = new CalibrationSession();
    const rest = [0, 0, -1, 0, 0, 0];
    session.startBind(pad(rest), STANDARD_BINDINGS);
    expect(session.statusText()).toContain("yaw fully right");

    session.observeBind(pad([1, 0, -1, 0, 0, 0]));
    expect(session.statusText()).toBe("Return sticks to center.");
    session.observeBind(pad(rest));
    expect(session.statusText()).toContain("throttle fully up");

    session.observeBind(pad([0, -1, -1, 0, 0, 0]));
    session.observeBind(pad(rest));
    expect(session.statusText()).toContain("roll fully right");

    session.observeBind(pad([0, 0, -1, 1, 0, 0]));
    session.observeBind(pad(rest));
    expect(session.statusText()).toContain("pitch fully back");

    const finished = session.observeBind(pad([0, 0, -1, 0, -1, 0]));
    expect(finished).toBe(true);
    expect(session.statusText()).toContain("Capture center");
    expect(session.bindings.axes).toEqual({ yaw: 0, throttle: 1, roll: 3, pitch: 4 });
  });
});
