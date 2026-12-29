import { describe, expect, it } from "vitest";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";

const ID = "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)";

function pad(axes: number[]): RawGamepadSnapshot {
  return {
    connected: true,
    id: ID,
    mapping: "",
    axes,
    buttons: [false, false, false, false, false, false],
    timestamp: 1,
    index: 0,
  };
}

describe("F3-20 input isolation", () => {
  it("fingerprints an RX-then-L2 pad at rest", () => {
    let current = pad([0, 0, 0, -1, 0, -1]);
    const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
      store: null,
      readPad: () => current,
    });
    const sample = input.sample(0.001);
    expect(input.getBindings().axes.roll).toBe(2);
    expect(sample.roll).toBeCloseTo(0, 5);
  });

  it("fingerprints the following L2-then-RX pad from its own rest pose", () => {
    let current = pad([0, 0, -1, 0, 0, -1]);
    const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
      store: null,
      readPad: () => current,
    });
    const sample = input.sample(0.001);
    expect(input.getBindings().axes.roll).toBe(3);
    expect(sample.roll).toBeCloseTo(0, 5);
    expect(sample.pitch).toBeCloseTo(0, 5);
  });
});
