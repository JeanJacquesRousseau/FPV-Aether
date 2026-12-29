import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";

const IDS = [
  "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
  "054c-09cc-Wireless Controller",
];

function pad(id: string, axes: number[], buttons: boolean[] = [false, false, false, false]): RawGamepadSnapshot {
  return {
    connected: true,
    id,
    mapping: "",
    axes,
    buttons,
    timestamp: 1,
    index: 0,
  };
}

beforeEach(() => resetInputState());

describe("F35 discriminating layout confirmation", () => {
  const cases = [
    {
      name: "layout A",
      held: [0, 0, -1, 0, 0, -1],
      rest: [0, 0, 0, -1, 0, -1],
      l2: [0, 0, 0, 0, 0, -1],
      rollRight: [0, 0, 0.5, -1, 0, -1],
      rollAxis: 2,
    },
    {
      name: "layout B",
      held: [0, 0, 0, -1, 0, -1],
      rest: [0, 0, -1, 0, 0, -1],
      l2: [0, 0, 0, 0, 0, -1],
      rollRight: [0, 0, -1, 0.5, 0, -1],
      rollAxis: 3,
    },
  ];

  for (const id of IDS) {
    for (const fixture of cases) {
      it(`does not cache or arm ${fixture.name} on ${id} until a discriminating change`, () => {
        let current = pad(id, fixture.held);
        let now = 0;
        const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
          store: null,
          readPad: () => current,
          now: () => now,
        });

        input.sample(0.001);
        now = 500;
        input.sample(0.001);
        expect(input.needsBind()).toBe(true);
        expect(input.getOsdHint()).toContain("BIND AXES");
        expect(input.getOsdHint()).toContain("L2");

        current = pad(id, fixture.held, [true, false, false, false]);
        input.sample(0.001);
        expect(input.isArmed()).toBe(false);

        current = pad(id, fixture.rest);
        input.sample(0.001);
        current = pad(id, fixture.rest, [true, false, false, false]);
        input.sample(0.001);
        // Release from the held pose returns a stick that only one layout owns, so this may confirm.
        // The held pose itself must not have cached the other layout.
        if (input.needsBind()) {
          expect(input.isArmed()).toBe(false);
        } else {
          expect(input.getBindings().axes.roll).toBe(fixture.rollAxis);
        }
      });

      it(`confirms ${fixture.name} on ${id} after one L2 press`, () => {
        let current = pad(id, fixture.rest);
        const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
          store: null,
          readPad: () => current,
        });
        input.sample(0.001);
        expect(input.needsBind()).toBe(true);
        current = pad(id, fixture.l2);
        input.sample(0.001);
        expect(input.needsBind()).toBe(false);
        expect(input.getBindings().axes.roll).toBe(fixture.rollAxis);

        current = pad(id, fixture.rest);
        input.sample(0.001);
        current = pad(id, fixture.rest, [true, false, false, false]);
        input.sample(0.001);
        expect(input.isArmed()).toBe(true);
        current = pad(id, fixture.rollRight);
        expect(input.sample(0.001).roll).toBeCloseTo(0.468, 3);
      });
    }
  }
});

describe("F36 bind banner clears when the layout is confirmed", () => {
  it("drops BIND AXES after confirmation without another Cross press", () => {
    const id = IDS[0]!;
    let current = pad(id, [0.5, 0, 0, -1, 0, -1]);
    const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
      store: null,
      readPad: () => current,
    });
    input.sample(0.001);
    current = pad(id, [0.5, 0, 0, -1, 0, -1], [true, false, false, false]);
    input.sample(0.001);
    expect(input.isArmed()).toBe(false);
    expect(input.getArmBlockReason()).toBe("BIND AXES");

    current = pad(id, [0, 0, 0, -1, 0, -1]);
    input.sample(0.001);
    current = pad(id, [0, 0, 0, 0, 0, -1]);
    input.sample(0.001);
    expect(input.needsBind()).toBe(false);
    expect(input.getArmBlockReason()).toBeNull();
    expect(input.getOsdHint()).toBeNull();
  });
});
