import { beforeEach, describe, expect, it } from "vitest";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";
import { resetInputState } from "../../src/input/bindings";

const ID = "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)";

function pad(axes: number[], buttons: boolean[] = [false, false, false, false]): RawGamepadSnapshot {
  return {
    connected: true,
    id: ID,
    mapping: "",
    axes,
    buttons,
    timestamp: 1,
    index: 0,
  };
}

beforeEach(() => resetInputState());

describe("F3-12 DS4 layout lock", () => {
  it("keeps RX-then-L2 through the QA stick and trigger sequence while armed", () => {
    let current = pad([0, 0, 0, -1, 0, -1]);
    let now = 0;
    const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
      store: null,
      readPad: () => current,
      now: () => now,
    });

    input.sample(0.001);
    current = pad([0, 0, 0, 0.5, 0, -1]);
    input.sample(0.001);
    current = pad([0, 0, 0, -1, 0, -1]);
    input.sample(0.001);
    expect(input.getBindings().axes.roll).toBe(2);
    expect(input.getBindings().axes.pitch).toBe(4);

    current = pad([0, 0, 0, -1, 0, -1], [true, false, false, false]);
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    current = pad([0, 0, 0, -1, 0, -1], [false, false, false, false]);
    input.sample(0.001);

    // Full left roll with L2 partly pressed: RX (index 2) to -1, L2 (index 3) to 0.
    current = pad([0, 0, -1, 0, 0, -1]);
    input.sample(0.001);
    const mid = input.sample(0.001);
    expect(input.getBindings().axes.roll).toBe(2);
    expect(input.getBindings().axes.pitch).toBe(4);
    expect(mid.roll).toBeLessThan(-0.9);

    current = pad([0, 0, -1, -1, 0, -1]);
    const back = input.sample(0.001);
    expect(input.getBindings().axes.roll).toBe(2);
    expect(back.roll).toBeLessThan(-0.9);
  });
});
