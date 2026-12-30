import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";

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

describe("failsafe hint clears on reset", () => {
  it("clears RX LOSS immediately when reset is pressed during the grace window", () => {
    let current = pad();
    let now = 0;
    const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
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

    current = { connected: false, id: "", mapping: "", axes: [], buttons: [], timestamp: 0, index: -1 };
    now = 40;
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    input.resetFlightState();
    expect(input.isFailsafe()).toBe(false);
    expect(input.getOsdHint()).not.toBe("CONTROLLER DISCONNECTED");

    now = 440;
    input.sample(0.001);
    expect(input.getOsdHint()).not.toBe("CONTROLLER DISCONNECTED");
  });
});
