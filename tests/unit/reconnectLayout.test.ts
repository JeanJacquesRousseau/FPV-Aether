import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";

beforeEach(() => resetInputState());

const ID = "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)";

function pad(axes: number[], buttons: boolean[] = [false, false, false, false]): RawGamepadSnapshot {
  return { connected: true, id: ID, mapping: "", axes, buttons, timestamp: 1, index: 0 };
}

describe("F34 reconnect clears the cached layout", () => {
  it("re-fingerprints layout B after a disconnect and reconnect between frames", () => {
    let current = pad([0, 0, 0, -1, 0, -1]);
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
    current = pad([0, 0, 0, 0.5, 0, -1]);
    input.sample(0.001);
    current = pad([0, 0, 0, -1, 0, -1]);
    input.sample(0.001);
    expect(input.getBindings().axes.roll).toBe(2);

    listeners.get("gamepaddisconnected")?.({ gamepad: { id: ID, index: 0 } });
    current = pad([0, 0, -1, 0, 0, -1]);
    listeners.get("gamepadconnected")?.({ gamepad: { id: ID, index: 0 } });
    now = 600;
    input.sample(0.001);
    expect(input.needsBind()).toBe(true);

    current = pad([0, 0, 0.5, 0, 0, -1]);
    input.sample(0.001);
    current = pad([0, 0, -1, 0, 0, -1]);
    input.sample(0.001);
    expect(input.needsBind()).toBe(false);
    expect(input.getBindings().axes.roll).toBe(3);

    current = pad([0, 0, -1, 0, 0, -1], [true, false, false, false]);
    input.sample(0.001);
    current = pad([0, 0, -1, 0, 0, -1]);
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    current = pad([0, 0, -1, 1, 0, -1]);
    const command = input.sample(0.001);
    expect(command.roll).toBeGreaterThan(0.9);
  });
});
