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

function armThenFailsafe(
  input: InputManager,
  setPad: (next: RawGamepadSnapshot) => void,
  advance: () => void,
): void {
  setPad(pad({ buttons: [false, false, false, false] }));
  input.sample(0.001);
  setPad(pad({ buttons: [true, false, false, false] }));
  input.sample(0.001);
  expect(input.isArmed()).toBe(true);
  setPad(disconnected());
  for (let i = 0; i < 400; i++) {
    advance();
    input.sample(0.001);
  }
  expect(input.isFailsafe()).toBe(true);
  expect(input.isArmed()).toBe(false);
}

beforeEach(() => resetInputState());

describe("F5 re-arm after failsafe", () => {
  it("lets a different pad arm with low throttle without Reset", () => {
    let current = pad();
    let now = 0;
    const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
      store: null,
      readPad: () => current,
      now: () => now,
    });
    armThenFailsafe(input, (next) => {
      current = next;
    }, () => {
      now += 1;
    });

    current = pad({ id: "Pad B", index: 1, buttons: [false, false, false, false] });
    input.sample(0.001);
    current = pad({ id: "Pad B", index: 1, buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
  });

  it("lets the same pad arm at a new index without Reset", () => {
    let current = pad();
    let now = 0;
    const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
      store: null,
      readPad: () => current,
      now: () => now,
    });
    armThenFailsafe(input, (next) => {
      current = next;
    }, () => {
      now += 1;
    });

    current = pad({ index: 2, buttons: [false, false, false, false] });
    input.sample(0.001);
    current = pad({ index: 2, buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
  });
});
