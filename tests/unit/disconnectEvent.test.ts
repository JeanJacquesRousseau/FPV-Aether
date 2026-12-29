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

beforeEach(() => resetInputState());

describe("F30 disconnect event over a stale pad list", () => {
  it("starts failsafe when gamepaddisconnected fires while the pad is still listed", () => {
    let current = pad();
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

    listeners.get("gamepaddisconnected")?.({ gamepad: { id: current.id, index: 0 } });
    // getGamepads() still returns the pad as connected, with an unchanged timestamp.
    for (let i = 0; i < 400; i++) {
      now += 1;
      input.sample(0.001);
    }
    expect(input.isArmed()).toBe(false);
    expect(input.isFailsafe()).toBe(true);
  });

  it("clears the disconnect event when the same pad timestamp advances", () => {
    let current = pad();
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
    });

    input.sample(0.001);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    listeners.get("gamepaddisconnected")?.({ gamepad: { id: current.id, index: 0 } });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    current = pad({ timestamp: 2, buttons: [false, false, false, false] });
    input.sample(0.001);
    for (let i = 0; i < 400; i++) input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
  });
});
