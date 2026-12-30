import { beforeEach, describe, expect, it } from "vitest";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";
import { resetInputState } from "../../src/input/bindings";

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

const fakeWindow = { addEventListener() {}, removeEventListener() {} } as unknown as Window;

beforeEach(() => resetInputState());

describe("F3-11 fresh arm rising edge", () => {
  it("does not arm on first connect when the arm button is already held", () => {
    const current = pad({ buttons: [true, false, false, false] });
    const input = new InputManager(defaultSettings(), fakeWindow, { store: null, readPad: () => current });
    input.sample(0.001);
    input.sample(0.001);
    expect(input.isArmed()).toBe(false);
  });

  it("does not re-arm when a second pad holds Cross through failsafe", () => {
    let current = pad();
    let now = 0;
    const input = new InputManager(defaultSettings(), fakeWindow, { store: null, readPad: () => current, now: () => now });
    input.sample(0.001);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    // Pad A is gone. Pad B is the remaining pad and Cross is already held.
    current = pad({ id: "Pad B", index: 1, buttons: [true, false, false, false] });
    for (let i = 0; i < 400; i++) {
      now += 1;
      input.sample(0.001);
    }
    expect(input.isFailsafe()).toBe(false);
    expect(input.isArmed()).toBe(true);

    for (let i = 0; i < 20; i++) input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);

    current = pad({ id: "Pad B", index: 1, buttons: [false, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
    current = pad({ id: "Pad B", index: 1, buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(false);
  });

  it("does not arm after a manual disarm until the arm input is released and pressed again", () => {
    let current = pad();
    const input = new InputManager(defaultSettings(), fakeWindow, { store: null, readPad: () => current });
    input.sample(0.001);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    current = pad({ buttons: [false, false, false, false] });
    input.sample(0.001);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(false);

    for (let i = 0; i < 5; i++) input.sample(0.001);
    expect(input.isArmed()).toBe(false);

    current = pad({ buttons: [false, false, false, false] });
    input.sample(0.001);
    current = pad({ buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
  });
});
