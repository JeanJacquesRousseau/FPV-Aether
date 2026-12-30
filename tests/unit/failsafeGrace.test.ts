import { beforeEach, describe, expect, it } from "vitest";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";
import { resetInputState } from "../../src/input/bindings";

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

describe("F23 failsafe grace recovery", () => {
  it("stays armed when the same latched pad returns within the grace window", () => {
    let current = pad({ buttons: [false, false, false, false] });
    let now = 0;
    const listeners = new Map<string, (event: { gamepad: { id: string; index: number } }) => void>();
    const target = {
      addEventListener(type: string, listener: (event: { gamepad: { id: string; index: number } }) => void) {
        listeners.set(type, listener);
      },
      removeEventListener() {},
    } as unknown as Window;
    const input = new InputManager(defaultSettings(), target, {
      store: null,
      readPad: () => current,
      now: () => now,
    });

    input.sample(0.001);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    current = pad({ axes: [0, -1, 0.3, 0], buttons: [false, false, false, false], timestamp: 2 });
    input.sample(0.001);

    listeners.get("gamepaddisconnected")?.({ gamepad: { id: current.id, index: 0 } });
    current = disconnected();
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    for (let i = 0; i < 150; i++) {
      now += 1;
      input.sample(0.001);
    }

    current = pad({ axes: [0, -1, 0.3, 0], buttons: [false, false, false, false], timestamp: 3 });
    listeners.get("gamepadconnected")?.({ gamepad: { id: current.id, index: 0 } });
    const command = input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
    expect(input.getOsdHint()).not.toBe("CONTROLLER DISCONNECTED");

    for (let i = 0; i < 250; i++) {
      now += 1;
      input.sample(0.001);
    }
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
    expect(command.throttle).toBe(0.5);
    current = pad({ axes: [0, 0, 0, 0], buttons: [false, false, false, false], timestamp: 4 });
    for (let i = 0; i < 160; i++) input.sample(0.001);
    current = pad({ axes: [0, -1, 0.3, 0], buttons: [false, false, false, false], timestamp: 5 });
    for (let i = 0; i < 260; i++) input.sample(0.001);
    expect(input.sample(0.001).throttle).toBeGreaterThan(0.5);
  });
});
