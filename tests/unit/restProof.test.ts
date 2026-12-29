import { beforeEach, describe, expect, it } from "vitest";
import { fingerprintCacheKey, forgetFingerprintedProfile, setMappingLocked } from "../../src/input/bindings";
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

function manager(readPad: () => RawGamepadSnapshot, now: () => number): InputManager {
  setMappingLocked(false);
  forgetFingerprintedProfile(ID);
  return new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
    store: null,
    readPad,
    now,
  });
}

beforeEach(() => resetInputState());

describe("F4-19 rest proof before fingerprint", () => {
  const cases = [
    {
      name: "RX-then-L2 held first",
      held: [0, 0, -1, 0, 0, -1],
      rest: [0, 0, 0, -1, 0, -1],
      rollRight: [0, 0, 0.5, -1, 0, -1],
    },
    {
      name: "L2-then-RX held first",
      held: [0, 0, 0, -1, 0, -1],
      rest: [0, 0, -1, 0, 0, -1],
      rollRight: [0, 0, -1, 0.5, 0, -1],
    },
  ];

  for (const fixture of cases) {
    it(`does not arm ${fixture.name} from the held pose, and maps roll after a rest proof`, () => {
      let current = pad(fixture.held);
      let now = 0;
      const input = manager(() => current, () => now);

      input.sample(0.001);
      expect(input.needsBind()).toBe(true);
      expect(input.getOsdHint()).toBe("BIND AXES");

      current = pad(fixture.held, [true, false, false, false]);
      input.sample(0.001);
      expect(input.isArmed()).toBe(false);

      current = pad(fixture.rest);
      now = 600;
      input.sample(0.001);
      now = 1100;
      input.sample(0.001);
      expect(input.needsBind()).toBe(false);
      expect(fingerprintCacheKey(current)).toContain(ID);

      current = pad(fixture.rest, [true, false, false, false]);
      input.sample(0.001);
      expect(input.isArmed()).toBe(true);

      current = pad(fixture.rollRight);
      const command = input.sample(0.001);
      expect(command.roll).toBeCloseTo(0.468, 3);
    });
  }

  it("resets the rest proof when a candidate stick reaches full deflection", () => {
    let current = pad([0, 0, 0, -1, 0, -1]);
    let now = 0;
    const input = manager(() => current, () => now);
    input.sample(0.001);
    now = 300;
    current = pad([0, 0, -1, -1, 0, -1]);
    input.sample(0.001);
    now = 800;
    current = pad([0, 0, 0, -1, 0, -1]);
    input.sample(0.001);
    expect(input.needsBind()).toBe(true);
    now = 1300;
    input.sample(0.001);
    expect(input.needsBind()).toBe(false);
  });
});
