import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";

beforeEach(() => resetInputState());

function pad(buttons: boolean[]): RawGamepadSnapshot {
  return {
    connected: true,
    id: "Wireless Controller (Vendor: 054c Product: 09cc)",
    mapping: "standard",
    axes: [0, 1, 0, 0],
    buttons,
    timestamp: 1,
    index: 0,
  };
}

describe("F3-17 reconnect seeds the held arm button", () => {
  it("does not arm when Cross stays held across a disconnect and reconnect between frames", () => {
    let current = pad([false, false, false, false]);
    const listeners = new Map<string, (event: { gamepad: { id: string; index: number } }) => void>();
    const target = {
      addEventListener(type: string, listener: (event: { gamepad: { id: string; index: number } }) => void) {
        listeners.set(type, listener);
      },
      removeEventListener() {},
    } as unknown as Window;
    const input = new InputManager(defaultSettings(), target, { store: null, readPad: () => current });
    input.sample(0.001);

    current = pad([true, false, false, false]);
    listeners.get("gamepaddisconnected")?.({ gamepad: { id: current.id, index: 0 } });
    listeners.get("gamepadconnected")?.({ gamepad: { id: current.id, index: 0 } });
    input.sample(0.001);
    input.sample(0.001);
    expect(input.isArmed()).toBe(false);

    current = pad([false, false, false, false]);
    input.sample(0.001);
    current = pad([true, false, false, false]);
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
  });
});
