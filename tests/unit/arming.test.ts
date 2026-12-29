import { beforeEach, describe, expect, it } from "vitest";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";
import { resetInputState } from "../../src/input/bindings";

const fakeWindow = { addEventListener() {}, removeEventListener() {} } as unknown as Window;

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

describe("arming and pad latch", () => {
  it("F7: first arm is blocked unless throttle is at or below 5%", () => {
    let current = pad({ axes: [0, -1, 0, 0], buttons: [false, false, false, false] });
    const input = new InputManager(defaultSettings(), fakeWindow, { store: null, readPad: () => current });
    input.sample(0.001);
    current = pad({ axes: [0, -1, 0, 0], buttons: [true, false, false, false] });
    const command = input.sample(0.001);
    expect(input.isArmed()).toBe(false);
    expect(input.getArmBlockReason()).toBe("THROTTLE");
    expect(command.throttle).toBeGreaterThan(0.5);
  });

  it("F4: steady connected input does not failsafe when the timestamp is unchanged", () => {
    let current = pad({ timestamp: 1, axes: [0, 1, 0, 0], buttons: [false, false, false, false] });
    let now = 0;
    const input = new InputManager(defaultSettings(), fakeWindow, {
      store: null,
      readPad: () => current,
      now: () => now,
    });
    input.sample(0.001);
    current = pad({ timestamp: 1, axes: [0, 1, 0, 0], buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    current = pad({ timestamp: 2, axes: [0, -0.6, 0.4, 0], buttons: [false, false, false, false] });
    now = 16;
    input.sample(0.001);
    current = pad({ timestamp: 2, axes: [0, -0.6, 0.4, 0], buttons: [false, false, false, false] });
    for (now = 216; now <= 2316; now += 200) input.sample(0.001);
    const command = input.sample(0.001);
    expect(input.isFailsafe()).toBe(false);
    expect(input.isArmed()).toBe(true);
    expect(command.roll).toBeGreaterThan(0);
  });

  it("F5: a second pad never takes over while the latched pad is armed", () => {
    const firstUp = pad({ id: "Pad A", index: 0, axes: [0, 1, 0, 0], buttons: [false, false, false, false] });
    const first = pad({ id: "Pad A", index: 0, axes: [0, 1, 0, 0], buttons: [true, false, false, false] });
    const second = pad({ id: "Pad B", index: 1, axes: [0.7, -1, 0, 0], buttons: [false, false, false, false] });
    let pads = [firstUp, second];
    let now = 0;
    const input = new InputManager(defaultSettings(), fakeWindow, {
      store: null,
      now: () => now,
      readPad: () => pads.find((item) => item.id === "Pad A") ?? {
        connected: false,
        id: "",
        mapping: "",
        axes: [],
        buttons: [],
        timestamp: 0,
        index: -1,
      },
    });
    input.sample(0.001);
    pads = [first, second];
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    pads = [second];
    let command = input.sample(0.001);
    expect(command.roll).toBe(0);
    for (let i = 0; i < 400; i++) {
      now += 1;
      command = input.sample(0.001);
    }
    expect(input.isArmed()).toBe(false);
    expect(input.isFailsafe()).toBe(true);
  });
});
