import { beforeEach, describe, expect, it } from "vitest";
import {
  defaultBindingsForPad,
  fingerprintDs4BtProfile,
  forgetFingerprintedProfile,
  observeRestProof,
  setMappingLocked,
} from "../../src/input/bindings";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import { padNeedsBind, resolveInputConfig } from "../../src/input/resolve";
import type { RawGamepadSnapshot } from "../../src/input/types";
import { resetInputState } from "../../src/input/bindings";

const IDS = [
  "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
  "054c-09cc-Wireless Controller",
];

function pad(id: string, axes: number[], partial: Partial<RawGamepadSnapshot> = {}): RawGamepadSnapshot {
  return {
    connected: true,
    id,
    mapping: "",
    axes,
    buttons: [false, false, false, false],
    timestamp: 1,
    index: 0,
    ...partial,
  };
}

beforeEach(() => resetInputState());

describe("F25 DS4 Bluetooth fingerprint", () => {
  for (const id of IDS) {
    it(`selects RX-then-L2 for ${id}`, () => {
      const rest = pad(id, [0, 0, 0, -1, 0, -1]);
      setMappingLocked(false);
      forgetFingerprintedProfile(id);
      expect(fingerprintDs4BtProfile(rest)?.axes.roll).toBe(2);
      expect(padNeedsBind(rest, null)).toBe(true);
      observeRestProof(rest, 0);
      observeRestProof(pad(id, [0, 0, 0, 0.5, 0, -1]), 1);
      expect(defaultBindingsForPad(rest).axes.pitch).toBe(4);
      expect(padNeedsBind(rest, null)).toBe(false);
    });

    it(`selects L2-then-RX for ${id}`, () => {
      const rest = pad(id, [0, 0, -1, 0, 0, -1]);
      setMappingLocked(false);
      forgetFingerprintedProfile(id);
      expect(fingerprintDs4BtProfile(rest)?.axes.roll).toBe(3);
      expect(padNeedsBind(rest, null)).toBe(true);
      observeRestProof(rest, 0);
      observeRestProof(pad(id, [0, 0, 0.5, 0, 0, -1]), 1);
      expect(defaultBindingsForPad(rest).axes.roll).toBe(3);
      expect(padNeedsBind(rest, null)).toBe(false);

      let live = pad(id, [0, 0, -1, 0, 0, -1], { buttons: [false, false, false, false] });
      let now = 0;
      const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
        store: null,
        readPad: () => live,
        now: () => now,
      });
      input.sample(0.001);
      live = pad(id, [0, 0, 0.5, 0, 0, -1]);
      input.sample(0.001);
      live = pad(id, [0, 0, -1, 0, 0, -1]);
      input.sample(0.001);
      live = pad(id, [0, 0, -1, 0, 0, -1], { buttons: [true, false, false, false] });
      const command = input.sample(0.001);
      expect(command.roll).toBe(0);
      expect(input.needsBind()).toBe(false);
      expect(input.isArmed()).toBe(true);
    });
  }

  it("requires Bind axes when the rest fingerprint is ambiguous or a stick is off-center", () => {
    const ambiguous = pad("054c-09cc-ambiguous", [0, 0, 0, 0, 0, 0]);
    expect(fingerprintDs4BtProfile(ambiguous)).toBeNull();
    expect(padNeedsBind(ambiguous, null)).toBe(true);

    const skewed = pad("054c-09cc-skewed", [0.8, 0, -1, 0, 0, -1]);
    expect(padNeedsBind(skewed, null)).toBe(true);
    const resolved = resolveInputConfig(defaultSettings(), skewed, null);
    expect(resolved.needsBind).toBe(true);
  });
});
