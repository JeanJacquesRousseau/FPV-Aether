import { describe, expect, it } from "vitest";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import { resetInputState } from "../../src/input/bindings";
import type { RawGamepadSnapshot } from "../../src/input/types";
import { beforeEach } from "vitest";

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

function disconnected(): RawGamepadSnapshot {
  return { connected: false, id: "", mapping: "", axes: [], buttons: [], timestamp: 0, index: -1 };
}

describe("F33 loss timestamp during a frame stall", () => {
  it("failsafes when a disconnect event happens during a stall and the pad returns before the next frame", () => {
    const clock = { now: 0 };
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
      now: () => clock.now,
    });
    input.sample(0.001);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    current = pad();
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    clock.now = 40;
    listeners.get("gamepaddisconnected")?.({ gamepad: { id: current.id, index: 0 } });
    current = disconnected();
    clock.now = 1200;
    current = pad({ timestamp: 2 });
    listeners.get("gamepadconnected")?.({ gamepad: { id: current.id, index: 0 } });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
  });

  it("failsafes a silent loss whose last present frame is older than the grace", () => {
    const clock = { now: 0 };
    let current = pad();
    const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
      store: null,
      readPad: () => current,
      now: () => clock.now,
    });
    input.sample(0.001);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    current = pad();
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    current = disconnected();
    clock.now = 1150;
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(true);
  });

  it("still recovers when the pad returns within the grace", () => {
    const clock = { now: 0 };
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
      now: () => clock.now,
    });
    input.sample(0.001);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    current = pad();
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    clock.now = 30;
    listeners.get("gamepaddisconnected")?.({ gamepad: { id: current.id, index: 0 } });
    current = disconnected();
    clock.now = 180;
    current = pad({ timestamp: 2, axes: [0, -1, 0, 0] });
    listeners.get("gamepadconnected")?.({ gamepad: { id: current.id, index: 0 } });
    const command = input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
    expect(command.throttle).toBe(0.5);
    current = pad({ timestamp: 3, axes: [0, 0, 0, 0] });
    for (let i = 0; i < 160; i++) input.sample(0.001);
    current = pad({ timestamp: 4, axes: [0, -1, 0, 0] });
    for (let i = 0; i < 260; i++) input.sample(0.001);
    expect(input.sample(0.001).throttle).toBeGreaterThan(0.5);
  });
});
