import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";

beforeEach(() => resetInputState());

const ID = "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)";

function pad(partial: Partial<RawGamepadSnapshot> = {}): RawGamepadSnapshot {
  return {
    connected: true,
    id: ID,
    mapping: "",
    axes: [0, 0, 0, -1, 0, -1],
    buttons: [false, false, false, false],
    timestamp: 1,
    index: 0,
    ...partial,
  };
}

describe("F3-19 armed shape change", () => {
  it("keeps the locked layout when the new shape can still be read, and failsafes when it cannot", () => {
    let current = pad();
    let now = 0;
    const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
      store: null,
      readPad: () => current,
      now: () => now,
    });
    input.sample(0.001);
    current = pad({ axes: [0, 0, 0, 0.5, 0, -1] });
    input.sample(0.001);
    current = pad();
    input.sample(0.001);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    current = pad();
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.getBindings().axes.roll).toBe(2);

    current = pad({ axes: [0, 0, 0.5, -1, 0, -1, 0], buttons: [false, false, false, false, false] });
    const readable = input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.getBindings().axes.roll).toBe(2);
    expect(readable.roll).toBeGreaterThan(0.4);

    current = pad({ axes: [0, 0], buttons: [false] });
    input.sample(0.001);
    now = 900;
    input.sample(0.001);
    expect(input.isArmed()).toBe(false);
    expect(input.isFailsafe()).toBe(true);
  });
});
