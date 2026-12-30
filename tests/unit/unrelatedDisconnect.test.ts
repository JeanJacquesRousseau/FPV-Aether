import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";

beforeEach(() => resetInputState());

function pad(partial: Partial<RawGamepadSnapshot> = {}): RawGamepadSnapshot {
  return {
    connected: true,
    id: "Pad A",
    mapping: "standard",
    axes: [0, 1, 0, 0],
    buttons: [false, false, false, false],
    timestamp: 1,
    index: 0,
    ...partial,
  };
}

describe("N17 unrelated disconnect", () => {
  it("does not failsafe when a different pad disconnects", () => {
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
    current = pad();
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    listeners.get("gamepaddisconnected")?.({ gamepad: { id: "Pad B", index: 1 } });
    now = 250;
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
    expect(input.getOsdHint()).not.toBe("CONTROLLER DISCONNECTED");
  });

  it("ignores pad disconnects during keyboard-only flight", () => {
    let current: RawGamepadSnapshot = {
      connected: false,
      id: "",
      mapping: "",
      axes: [],
      buttons: [],
      timestamp: 0,
      index: -1,
    };
    let now = 0;
    const listeners = new Map<string, (event: { gamepad: { id: string; index: number } }) => void>();
    const keyListeners = new Map<string, (event: KeyboardEvent) => void>();
    const target = {
      addEventListener(type: string, listener: (event: never) => void) {
        if (type === "keydown" || type === "keyup") keyListeners.set(type, listener as (event: KeyboardEvent) => void);
        else listeners.set(type, listener as (event: { gamepad: { id: string; index: number } }) => void);
      },
      removeEventListener() {},
    } as unknown as Window;
    const input = new InputManager(defaultSettings(), target, {
      store: null,
      readPad: () => current,
      now: () => now,
    });
    input.sample(0.001);
    keyListeners.get("keydown")?.({ code: "Space", repeat: false, preventDefault() {} } as KeyboardEvent);
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    listeners.get("gamepaddisconnected")?.({ gamepad: { id: "Pad B", index: 1 } });
    now = 250;
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
  });
});
