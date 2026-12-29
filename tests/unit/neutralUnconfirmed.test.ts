import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";

beforeEach(() => resetInputState());

function pad(axes: number[]): RawGamepadSnapshot {
  return {
    connected: true,
    id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
    mapping: "",
    axes,
    buttons: [false, false, false, false],
    timestamp: 1,
    index: 0,
  };
}

describe("F3-24 neutral commands while unconfirmed", () => {
  it("keeps sticks and throttle at zero until the layout is confirmed", () => {
    let current = pad([0, 0, -1, 0, 0, -1]);
    const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
      store: null,
      readPad: () => current,
    });
    const held = input.sample(0.001);
    expect(input.needsBind()).toBe(true);
    expect(held.pitch).toBe(0);
    expect(held.roll).toBe(0);
    expect(held.throttle).toBe(0);

    current = pad([0, 0, 0, -1, 0, -1]);
    const rest = input.sample(0.001);
    expect(rest.roll).toBe(0);
    expect(rest.pitch).toBe(0);
    expect(rest.yaw).toBe(0);
    expect(rest.throttle).toBe(0);
  });
});
