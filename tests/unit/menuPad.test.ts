import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";

function pad(buttons: boolean[], axes = [0, 0, 0, 0], timestamp = 1): RawGamepadSnapshot {
  return {
    connected: true,
    id: "Wireless Controller (Vendor: 054c Product: 09cc)",
    mapping: "standard",
    axes,
    buttons,
    timestamp,
    index: 0,
  };
}

beforeEach(() => resetInputState());

describe("weather menu pad edges", () => {
  it("fires Cross and Circle once on press and keeps menu buttons out of the RC frame", () => {
    let current = pad(Array(18).fill(false));
    let now = 0;
    const target = { addEventListener() {}, removeEventListener() {} } as unknown as Window;
    const input = new InputManager(defaultSettings(), target, {
      store: null,
      readPad: () => current,
      now: () => now,
    });
    input.setPaused(true);
    input.setMenuCaptured(true);

    current = pad(Object.assign(Array(18).fill(false), { 0: true }), [0, 0, 0, 0], 2);
    now = 16;
    expect(input.pollMenu(now).select).toBe(true);
    expect(input.pollMenu(now + 16).select).toBe(false);

    current = pad(Object.assign(Array(18).fill(false), { 1: true }), [0, 0, 0, 0], 3);
    now = 48;
    expect(input.pollMenu(now).cancel).toBe(true);
    expect(input.pollMenu(now + 16).cancel).toBe(false);

    current = pad(Object.assign(Array(18).fill(false), { 0: true, 9: true }), [0.8, -0.8, 0.4, 0.4], 4);
    const command = input.sample(0.001);
    expect(command.roll).toBe(0);
    expect(command.pitch).toBe(0);
    expect(command.yaw).toBe(0);
    expect(input.isArmed()).toBe(false);
  });
});
