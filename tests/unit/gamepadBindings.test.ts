import { beforeEach, describe, expect, it } from "vitest";
import {
  defaultBindingsForPad,
  forgetFingerprintedProfile,
  observeRestProof,
  setMappingLocked,
  detectMovedAxis,
  loadPadBindings,
  readBoundAxis,
  resolvePadBindings,
  savePadBindings,
  STANDARD_BINDINGS,
} from "../../src/input/bindings";
import { CalibrationSession } from "../../src/input/calibration";
import { processAxis } from "../../src/input/mapping";
import type { RawGamepadSnapshot } from "../../src/input/types";
import { resetInputState } from "../../src/input/bindings";

function memoryStore(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    getItem(key: string) {
      return data[key] ?? null;
    },
    setItem(key: string, value: string) {
      data[key] = value;
    },
  };
}

/** Non-standard pad: mapping "", yaw and roll axes swapped versus the standard layout. */
function swappedPad(partial: Partial<RawGamepadSnapshot> = {}): RawGamepadSnapshot {
  return {
    connected: true,
    id: "Mock Pad (Vendor: 054c Product: 09cc)",
    mapping: "",
    // Standard would be [yaw, throttle, roll, pitch]. This mock swaps yaw and roll.
    axes: [0.8, -1, -0.6, 0.4, 0, 0],
    buttons: [false, false, false, false],
    timestamp: 1,
    index: 0,
    ...partial,
  };
}

beforeEach(() => resetInputState());

describe("gamepad bindings", () => {
  it("uses the standard axis order when mapping is standard", () => {
    const pad = swappedPad({ mapping: "standard", axes: [-0.6, -1, 0.8, 0.4] });
    const bindings = defaultBindingsForPad(pad);
    expect(bindings.axes).toEqual(STANDARD_BINDINGS.axes);
    expect(readBoundAxis(pad, bindings, "yaw")).toBe(-0.6);
    expect(readBoundAxis(pad, bindings, "roll")).toBe(0.8);
  });

  it("does not hardcode axes 0-3 for a non-standard DualShock 4 id", () => {
    const rest = swappedPad({
      axes: [0, 0, 0, -1, 0, -1],
    });
    setMappingLocked(false);
    forgetFingerprintedProfile(rest.id);
    observeRestProof(rest, 0);
    observeRestProof(swappedPad({ axes: [0, 0, 0, 0.5, 0, -1] }), 1);
    const bindings = defaultBindingsForPad(rest);
    const pad = swappedPad({
      axes: [0, 0, 0, -1, 0.7, -1],
    });
    expect(pad.mapping).toBe("");
    expect(bindings.axes.pitch).toBe(4);
    expect(readBoundAxis(pad, bindings, "pitch")).toBe(0.7);
  });

  it("detects swapped yaw/roll on a mapping '' pad during bind axes", () => {
    const rest = swappedPad({ axes: [0, 0, 0, 0, 0, 0] });
    const session = new CalibrationSession();
    session.startBind(rest, STANDARD_BINDINGS);

    session.observeBind(swappedPad({ axes: [0, 0, 0.9, 0, 0, 0] })); // yaw right on axis 2
    session.observeBind(swappedPad({ axes: [0, 0, 0, 0, 0, 0] }));
    session.observeBind(swappedPad({ axes: [0, -0.95, 0, 0, 0, 0] })); // throttle up
    session.observeBind(swappedPad({ axes: [0, 0, 0, 0, 0, 0] }));
    session.observeBind(swappedPad({ axes: [0.85, 0, 0, 0, 0, 0] })); // roll right on axis 0
    session.observeBind(swappedPad({ axes: [0, 0, 0, 0, 0, 0] }));
    session.observeBind(swappedPad({ axes: [0, 0, 0, 0.9, 0, 0] })); // pitch back
    session.observeBind(swappedPad({ axes: [0, 0, 0, 0, 0, 0] }));

    expect(session.bindings.axes.yaw).toBe(2);
    expect(session.bindings.axes.throttle).toBe(1);
    expect(session.bindings.axes.roll).toBe(0);
    expect(session.bindings.axes.pitch).toBe(3);
    expect(session.bindings.invert.throttle).toBe(true);
    expect(session.bindings.invert.pitch).toBe(true);

    const live = swappedPad();
    expect(readBoundAxis(live, session.bindings, "yaw")).toBe(-0.6);
    expect(readBoundAxis(live, session.bindings, "roll")).toBe(0.8);

    const yaw = processAxis(
      readBoundAxis(live, session.bindings, "yaw"),
      { min: -1, center: 0, max: 1 },
      { deadzone: 0, expo: 0, invert: session.bindings.invert.yaw },
    );
    const roll = processAxis(
      readBoundAxis(live, session.bindings, "roll"),
      { min: -1, center: 0, max: 1 },
      { deadzone: 0, expo: 0, invert: session.bindings.invert.roll },
    );
    expect(yaw).toBeCloseTo(-0.6);
    expect(roll).toBeCloseTo(0.8);
  });

  it("persists bindings per gamepad id", () => {
    const store = memoryStore();
    const pad = swappedPad();
    const bindings = {
      ...STANDARD_BINDINGS,
      axes: { yaw: 2, throttle: 1, roll: 0, pitch: 3 },
    };
    savePadBindings(store, pad.id, bindings);
    expect(loadPadBindings(store, pad.id)?.axes.yaw).toBe(2);
    expect(loadPadBindings(store, "other-pad")).toBeNull();
    expect(resolvePadBindings(store, pad).axes.roll).toBe(0);
  });

  it("reports the moved axis and sign", () => {
    const detected = detectMovedAxis([0, 0, 0, 0], [0, -0.9, 0, 0], []);
    expect(detected).toEqual({ index: 1, invert: true, delta: -0.9 });
  });
});
