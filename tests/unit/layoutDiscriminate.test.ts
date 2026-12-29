import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";

beforeEach(() => resetInputState());

const IDS = [
  "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
  "054c-09cc-Wireless Controller",
];

function pad(id: string, axes: number[], buttons: boolean[] = [false, false, false, false]): RawGamepadSnapshot {
  return { connected: true, id, mapping: "", axes, buttons, timestamp: 1, index: 0 };
}

function run(id: string, frames: number[][]): InputManager {
  let current = pad(id, frames[0]!);
  const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
    store: null,
    readPad: () => current,
  });
  for (const axes of frames) {
    current = pad(id, axes);
    input.sample(0.001);
  }
  return input;
}

describe("F35 ambiguous release does not confirm a layout", () => {
  for (const id of IDS) {
    it(`layout A held release stays unconfirmed on ${id}`, () => {
      let current = pad(id, [0, 0, -1, 0, 0, -1]);
      const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
        store: null,
        readPad: () => current,
      });
      input.sample(0.001);
      current = pad(id, [0, 0, 0, 0, 0, -1]);
      input.sample(0.001);
      current = pad(id, [0, 0, 0, -1, 0, -1]);
      input.sample(0.001);
      current = pad(id, [0, 0, 0, -1, 0, -1], [true, false, false, false]);
      input.sample(0.001);
      current = pad(id, [0, 0, 0, -1, 0, -1]);
      input.sample(0.001);
      current = pad(id, [0, 0, 0.5, -1, 0, -1]);
      const command = input.sample(0.001);
      expect(input.needsBind()).toBe(true);
      expect(input.isArmed()).toBe(false);
      expect(command.roll).toBe(0);
    });

    it(`layout B held release stays unconfirmed on ${id}`, () => {
      const input = run(id, [
        [0, 0, 0, -1, 0, -1],
        [0, 0, 0, 0, 0, -1],
        [0, 0, -1, 0, 0, -1],
      ]);
      input.sample(0.001);
      expect(input.needsBind()).toBe(true);
      expect(input.isArmed()).toBe(false);
    });

    it(`L2 held then released to halfway stays unconfirmed on ${id}`, () => {
      const input = run(id, [
        [0, 0, 0, 1, 0, -1],
        [0, 0, 0, 0, 0, -1],
      ]);
      expect(input.needsBind()).toBe(true);
    });

    it(`layout B L2 held then released to halfway stays unconfirmed on ${id}`, () => {
      const input = run(id, [
        [0, 0, 1, 0, 0, -1],
        [0, 0, 0, 0, 0, -1],
      ]);
      expect(input.needsBind()).toBe(true);
    });
  }
});

describe("N20 slow trigger press accumulates travel from rest", () => {
  for (const axis of [3, 5]) {
    for (const durationMs of [288, 480]) {
      it(`confirms layout A after a ${durationMs} ms press of axis ${axis}`, () => {
        const id = IDS[0]!;
        let current = pad(id, [0, 0, 0, -1, 0, -1]);
        const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
          store: null,
          readPad: () => current,
        });
        input.sample(0.016);
        const steps = Math.round(durationMs / 16);
        for (let step = 1; step <= steps; step++) {
          const axes = [0, 0, 0, -1, 0, -1];
          axes[axis] = -1 + (2 * step) / steps;
          current = pad(id, axes);
          input.sample(0.016);
        }
        expect(input.needsBind()).toBe(false);
        expect(input.getBindings().axes.roll).toBe(2);
      });
    }
  }
});
