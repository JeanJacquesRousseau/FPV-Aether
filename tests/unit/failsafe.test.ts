import { beforeEach, describe, expect, it } from "vitest";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import { GamepadWatch } from "../../src/input/gamepadWatch";
import type { RawGamepadSnapshot } from "../../src/input/types";
import { resetInputState } from "../../src/input/bindings";

function pad(partial: Partial<RawGamepadSnapshot> = {}): RawGamepadSnapshot {
  return {
    connected: true,
    id: "Wireless Controller (Vendor: 054c Product: 09cc)",
    mapping: "standard",
    axes: [0, 0, 0, 0],
    buttons: [false, false, false, false],
    timestamp: 1,
    index: 0,
    ...partial,
  };
}

function disconnected(): RawGamepadSnapshot {
  return {
    connected: false,
    id: "",
    mapping: "",
    axes: [],
    buttons: [],
    timestamp: 0,
    index: -1,
  };
}

beforeEach(() => resetInputState());

describe("gamepad watch", () => {
  it("detects a pad that disappears from getGamepads()", () => {
    const watch = new GamepadWatch();
    expect(watch.observe(pad({ timestamp: 1 }), 0).lost).toBe(false);
    const lost = watch.observe(disconnected(), 16);
    expect(lost.justLost).toBe(true);
    expect(lost.lost).toBe(true);
  });

  it("does not treat a frozen timestamp as RX loss", () => {
    const watch = new GamepadWatch();
    watch.observe(pad({ timestamp: 1 }), 0);
    watch.observe(pad({ timestamp: 2 }), 16);
    const held = watch.observe(pad({ timestamp: 2 }), 2300);
    expect(held.lost).toBe(false);
    expect(held.justLost).toBe(false);
  });

  it("warns only after a timestamp stays frozen for 10 s", () => {
    const watch = new GamepadWatch();
    watch.observe(pad({ timestamp: 1 }), 0);
    watch.observe(pad({ timestamp: 2 }), 16);
    expect(watch.observe(pad({ timestamp: 2 }), 2300).timestampWarning).toBe(false);
    expect(watch.observe(pad({ timestamp: 2 }), 10_020).timestampWarning).toBe(true);
  });
});

describe("RX loss failsafe", () => {
  it("disarms, zeros throttle, and requires a low-throttle re-arm after reconnect", () => {
    let current = pad({ timestamp: 1, buttons: [false, false, false, false] });
    let now = 0;
    const target = { addEventListener() {}, removeEventListener() {} } as unknown as Window;
    const input = new InputManager(defaultSettings(), target, {
      store: null,
      readPad: () => current,
      now: () => now,
    });

    input.sample(0.001);
    current = pad({ timestamp: 2, axes: [0, 1, 0, 0], buttons: [true, false, false, false] });
    now = 16;
    let command = input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    current = pad({ timestamp: 3, axes: [0, -1, 0, 0], buttons: [false, false, false, false] });
    now = 32;
    command = input.sample(0.001);
    expect(command.throttle).toBeGreaterThan(0.5);

    current = disconnected();
    now = 48;
    command = input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(command.throttle).toBeGreaterThan(0.5);

    for (let i = 0; i < 400; i++) {
      now += 1;
      command = input.sample(0.001);
    }
    expect(input.isFailsafe()).toBe(true);
    expect(input.isArmed()).toBe(false);
    expect(command.throttle).toBe(0);

    current = pad({ timestamp: 3, axes: [0, -1, 0, 0], buttons: [false, false, false, false] });
    now = 48;
    command = input.sample(0.001);
    expect(input.isFailsafe()).toBe(true);
    expect(input.isArmed()).toBe(false);

    current = pad({ timestamp: 4, axes: [0, -1, 0, 0], buttons: [true, false, false, false] });
    now = 64;
    command = input.sample(0.001);
    expect(input.isArmed()).toBe(false);
    expect(input.isFailsafe()).toBe(true);

    current = pad({ timestamp: 5, axes: [0, -1, 0, 0], buttons: [false, false, false, false] });
    now = 80;
    input.sample(0.001);

    current = pad({ timestamp: 6, axes: [0, 1, 0, 0], buttons: [true, false, false, false] });
    now = 96;
    command = input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
  });
});
