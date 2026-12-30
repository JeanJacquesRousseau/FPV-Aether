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
    axes: [0, -1, 0, 0],
    buttons: [false, false, false, false],
    timestamp: 1,
    index: 0,
    ...partial,
  };
}

function disconnected(): RawGamepadSnapshot {
  return { connected: false, id: "", mapping: "", axes: [], buttons: [], timestamp: 0, index: -1 };
}

function armedInput(clock: { now: number }, readPad: () => RawGamepadSnapshot): InputManager {
  const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
    store: null,
    readPad,
    now: () => clock.now,
  });
  input.sample(0.001);
  return input;
}

beforeEach(() => resetInputState());

describe("F31 wall-clock failsafe grace", () => {
  it("failsafes after a 1.2 s animation-frame suspension during a loss", () => {
    const clock = { now: 0 };
    let current = pad({ axes: [0, 1, 0, 0] });
    const input = armedInput(clock, () => current);
    current = pad({ axes: [0, 1, 0, 0], buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    current = disconnected();
    clock.now = 10;
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    // Frames stall for 1.2 s, then the pad is back when the next frame runs.
    clock.now = 1210;
    current = pad({ axes: [0, 1, 0, 0], timestamp: 2 });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
  });

  it("recovers from a 150 ms loss when the same pad reconnects promptly", () => {
    const clock = { now: 0 };
    let current = pad({ axes: [0, 1, 0, 0] });
    const input = armedInput(clock, () => current);
    current = pad({ axes: [0, 1, 0, 0], buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    current = disconnected();
    clock.now = 20;
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    clock.now = 170;
    current = pad({ axes: [0, -1, 0.2, 0], timestamp: 2 });
    const command = input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
    expect(command.throttle).toBe(0.5);
    current = pad({ axes: [0, 0, 0, 0], timestamp: 3 });
    for (let i = 0; i < 160; i++) input.sample(0.001);
    current = pad({ axes: [0, -1, 0.2, 0], timestamp: 4 });
    for (let i = 0; i < 260; i++) input.sample(0.001);
    expect(input.sample(0.001).throttle).toBeGreaterThan(0.5);
  });
});
