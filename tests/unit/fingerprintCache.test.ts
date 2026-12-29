import { beforeEach, describe, expect, it } from "vitest";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";
import { resetInputState } from "../../src/input/bindings";

const IDS = [
  "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
  "054c-09cc-Wireless Controller",
];

function disconnected(): RawGamepadSnapshot {
  return { connected: false, id: "", mapping: "", axes: [], buttons: [], timestamp: 0, index: -1 };
}

beforeEach(() => resetInputState());

describe("F27 fingerprint cache key", () => {
  for (const id of IDS) {
    it(`requires Bind axes when a 4-axis pad reuses the id of a 6-axis DS4 (${id})`, () => {
      let current: RawGamepadSnapshot = {
        connected: true,
        id,
        mapping: "",
        axes: [0, 0, 0, -1, 0, -1],
        buttons: [false, false, false, false],
        timestamp: 1,
        index: 0,
      };
      let now = 0;
      const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
        store: null,
        readPad: () => current,
        now: () => now,
      });
      input.sample(0.001);
      current = { ...current, axes: [0, 0, 0, 0.5, 0, -1] };
      input.sample(0.001);
      current = { ...current, axes: [0, 0, 0, -1, 0, -1] };
      input.sample(0.001);
      expect(input.needsBind()).toBe(false);

      current = disconnected();
      input.sample(0.001);

      current = {
        connected: true,
        id,
        mapping: "",
        axes: [0, 0, 0, 0],
        buttons: [false, false, false, false],
        timestamp: 2,
        index: 1,
      };
      input.sample(0.001);
      expect(input.needsBind()).toBe(true);
      expect(input.getOsdHint()).toContain("BIND AXES");

      current = { ...current, axes: [0, 0, 0, -1] };
      input.sample(0.001);
      current = { ...current, axes: [0, 0, 0, 0] };
      input.sample(0.001);
      current = { ...current, buttons: [true, false, false, false] };
      input.sample(0.001);
      expect(input.isArmed()).toBe(false);
      expect(input.getArmBlockReason()).toBe("BIND AXES");
    });
  }
});
