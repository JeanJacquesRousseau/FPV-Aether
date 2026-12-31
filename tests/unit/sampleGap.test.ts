import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";

beforeEach(() => resetInputState());

function pad(partial: Partial<RawGamepadSnapshot> = {}): RawGamepadSnapshot {
  return {
    connected: true,
    id: "Wireless Controller (Vendor: 054c Product: 09cc)",
    mapping: "standard",
    axes: [0, 1, 0, 0],
    buttons: [false, false, false, false],
    timestamp: 1,
    index: 0,
    ...partial,
  };
}

function arm(clock: { now: number }, readPad: () => RawGamepadSnapshot): InputManager {
  const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
    store: null,
    readPad,
    now: () => clock.now,
  });
  input.sample(0.001);
  return input;
}

describe("F33 sample gap while armed", () => {
  it("stays armed after a 1.1 s stall when the pad is listed again and no disconnect event fired", () => {
    const clock = { now: 0 };
    let current = pad();
    const input = arm(clock, () => current);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    current = pad();
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    current = { connected: false, id: "", mapping: "", axes: [], buttons: [], timestamp: 0, index: -1 };
    clock.now = 1100;
    current = pad({ timestamp: 2 });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
  });

  it("stays armed after a 1.1 s stall when the pad was never removed", () => {
    const clock = { now: 0 };
    let current = pad();
    const input = arm(clock, () => current);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    current = pad();
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    clock.now = 1100;
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
  });

  it("keeps keyboard-only flight armed after a stall longer than 0.3 s", () => {
    const clock = { now: 0 };
    const keys = new EventTarget();
    const none: RawGamepadSnapshot = {
      connected: false,
      id: "",
      mapping: "",
      axes: [],
      buttons: [],
      timestamp: 0,
      index: -1,
    };
    const input = new InputManager(defaultSettings(), keys as unknown as Window, {
      store: null,
      readPad: () => none,
      now: () => clock.now,
    });
    input.sample(0.001);
    const arm = new Event("keydown");
    Object.defineProperty(arm, "code", { value: "Space" });
    Object.defineProperty(arm, "repeat", { value: false });
    keys.dispatchEvent(arm);
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    clock.now = 400;
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
  });

  it("stays armed after a 250 ms stall", () => {
    const clock = { now: 0 };
    let current = pad();
    const input = arm(clock, () => current);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    current = pad({ axes: [0, -1, 0, 0] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    clock.now = 250;
    const command = input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
    expect(command.throttle).toBeGreaterThan(0.5);
  });
});
