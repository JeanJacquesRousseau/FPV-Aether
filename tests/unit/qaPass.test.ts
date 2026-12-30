import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot, ThrottleMode } from "../../src/input/types";

const ID = "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)";
const FF = "054c-09cc-Wireless Controller";
const A = [0, 0, 0, -1, 0, -1];
const B = [0, 0, -1, 0, 0, -1];

beforeEach(() => resetInputState());
afterEach(() => vi.unstubAllGlobals());

function snap(partial: Partial<RawGamepadSnapshot> = {}): RawGamepadSnapshot {
  return {
    connected: true,
    id: ID,
    mapping: "standard",
    axes: [0, 0, 0, 0],
    buttons: Array(18).fill(false),
    timestamp: 1,
    index: 0,
    ...partial,
  };
}

function harness(settings = defaultSettings()) {
  let now = 1000;
  let pads: (RawGamepadSnapshot | null)[] = [];
  const target = new EventTarget();
  vi.stubGlobal("navigator", {
    getGamepads: () =>
      pads.map((pad) =>
        pad
          ? { ...pad, axes: [...pad.axes], buttons: pad.buttons.map((pressed) => ({ pressed, value: pressed ? 1 : 0 })) }
          : null,
      ),
  });
  const input = new InputManager(settings, target as unknown as Window, { store: null, now: () => now });
  return {
    input,
    setPads(next: (RawGamepadSnapshot | null)[]) {
      pads = next;
    },
    sample(dt = 16) {
      now += dt;
      return input.sample(0.001);
    },
    advance(ms: number) {
      now += ms;
    },
    key(type: string, code: string) {
      const event = new Event(type) as Event & { code: string; repeat: boolean };
      Object.defineProperty(event, "code", { value: code });
      Object.defineProperty(event, "repeat", { value: false });
      target.dispatchEvent(event);
    },
    fire(type: string, pad: RawGamepadSnapshot) {
      const event = new Event(type);
      Object.defineProperty(event, "gamepad", { value: pad });
      target.dispatchEvent(event);
    },
  };
}

describe("F43 active pad loss after keyboard arm", () => {
  it("fails safe when the pad that took over flight is disconnected", () => {
    const h = harness();
    h.sample();
    h.key("keydown", "Space");
    h.sample();
    h.key("keyup", "Space");
    h.sample();
    expect(h.input.isArmed()).toBe(true);

    const pad = snap();
    h.setPads([pad]);
    h.fire("gamepadconnected", pad);
    h.sample();
    pad.axes = [0, -0.8, 0, 0];
    for (let i = 0; i < 8; i++) h.sample();
    expect(h.input.getLastProcessed()?.throttle).toBeGreaterThan(0.5);

    h.setPads([null]);
    h.fire("gamepaddisconnected", pad);
    h.advance(1500);
    const after = h.sample();
    expect(h.input.isArmed()).toBe(true);
    expect(h.input.isFailsafe()).toBe(true);
    expect(after.throttle).toBeGreaterThan(0.4);
    expect(h.input.getOsdHint()).toBe("CONTROLLER DISCONNECTED");
  });

  it("fails safe when a pad connected while armed is lost before it is touched", () => {
    const h = harness();
    h.sample();
    h.key("keydown", "Space");
    h.sample();
    h.key("keyup", "Space");
    h.sample();
    expect(h.input.isArmed()).toBe(true);

    const pad = snap();
    h.setPads([pad]);
    h.fire("gamepadconnected", pad);
    h.sample();
    h.setPads([null]);
    h.fire("gamepaddisconnected", pad);
    h.advance(1500);
    h.sample();
    expect(h.input.isArmed()).toBe(true);
    expect(h.input.isFailsafe()).toBe(true);
    expect(h.input.getLastProcessed()?.throttle ?? 0).toBeGreaterThan(0.4);
  });

  it("does not hand the stick throttle to the keyboard", () => {
    const h = harness();
    h.sample();
    h.key("keydown", "Space");
    h.sample();
    h.key("keyup", "Space");
    h.sample();
    const pad = snap();
    h.setPads([pad]);
    h.sample();
    pad.axes = [0, -0.8, 0, 0];
    h.sample();
    h.setPads([null]);
    h.fire("gamepaddisconnected", pad);
    h.sample();
    h.advance(400);
    h.sample();
    expect(h.input.getLastProcessed()?.throttle ?? 0).toBeGreaterThan(0.4);
  });
});

describe("F41 coherent layout detector", () => {
  for (const id of [ID, FF]) {
    it(`does not confirm the opposite layout when a stick and trigger move together (${id})`, () => {
      let current = snap({ id, mapping: "", axes: [...A], buttons: [false, false, false, false] });
      const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
        store: null,
        readPad: () => current,
      });
      const play = (axes: number[]) => {
        current = { ...current, axes };
        input.sample(0.001);
      };
      play(A);
      play([0.4, 0, 0, 1, 0, -1]);
      play([0, 0, 0, 0, 0, -1]);
      play(A);
      expect(input.getBindings().axes.roll).not.toBe(3);
      if (!input.needsBind()) expect(input.getBindings().axes.roll).toBe(2);
    });

    it(`does not treat a stick leaving -1 as a trigger press (${id})`, () => {
      let current = snap({ id, mapping: "", axes: [0, 0, -1, -1, 0, -1], buttons: [false, false, false, false] });
      const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
        store: null,
        readPad: () => current,
      });
      for (const axes of [
        [0, 0, -1, -1, 0, -1],
        [0, 0, -1, 0, 0, -1],
        [0, 0, -0.75, 0, 0, -1],
        [0, 0, 0, 0, 0, -1],
        A,
      ]) {
        current = { ...current, axes };
        input.sample(0.001);
      }
      expect(input.needsBind()).toBe(true);
      current = { ...current, axes: B, buttons: [true, false, false, false] };
      input.sample(0.001);
      expect(input.isArmed()).toBe(false);
    });

    it(`does not confirm the opposite layout B sequence when a stick and trigger move together (${id})`, () => {
      let current = snap({ id, mapping: "", axes: [...B], buttons: [false, false, false, false] });
      const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
        store: null,
        readPad: () => current,
      });
      for (const axes of [B, [0.4, 0, 1, 0, 0, -1], [0, 0, 0, 0, 0, -1], B]) {
        current = { ...current, axes };
        input.sample(0.001);
      }
      if (input.needsBind()) expect(input.isArmed()).toBe(false);
      else expect(input.getBindings().axes.roll).toBe(3);
    });

    it(`does not treat a layout B stick leaving -1 as a trigger press (${id})`, () => {
      let current = snap({ id, mapping: "", axes: [0, 0, -1, -1, 0, -1], buttons: [false, false, false, false] });
      const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
        store: null,
        readPad: () => current,
      });
      for (const axes of [
        [0, 0, -1, -1, 0, -1],
        [0, 0, 0, -1, 0, -1],
        [0, 0, 0, -0.75, 0, -1],
        [0, 0, 0, 0, 0, -1],
        B,
      ]) {
        current = { ...current, axes };
        input.sample(0.001);
      }
      expect(input.needsBind()).toBe(true);
      current = { ...current, axes: A, buttons: [true, false, false, false] };
      input.sample(0.001);
      expect(input.isArmed()).toBe(false);
    });
  }
});

describe("F3-28 replaced pad resets detection", () => {
  it("confirms a layout A pad that replaces an all-zero 8-axis pad with the same id", () => {
    const h = harness();
    const blank = snap({
      mapping: "",
      axes: [0, 0, 0, 0, 0, 0, 0, 0],
      buttons: Array(18).fill(false),
    });
    h.setPads([blank]);
    h.sample();
    h.advance(700);
    blank.buttons[0] = true;
    h.sample();
    blank.buttons[0] = false;
    h.sample();
    expect(h.input.isArmed()).toBe(false);
    expect(h.input.getArmBlockReason()).toBe("BIND AXES");

    const layoutA = snap({
      mapping: "",
      axes: [0, 0, 0, -1, 0, -1, 0, 0],
      buttons: Array(18).fill(false),
      timestamp: 2,
    });
    h.setPads([layoutA]);
    h.sample();
    h.advance(900);
    h.sample();
    expect(h.input.needsBind()).toBe(true);

    layoutA.axes = [0, 0, 0, 0.5, 0, -1, 0, 0];
    h.sample();
    layoutA.axes = [0, 0, 0, -1, 0, -1, 0, 0];
    h.sample();
    expect(h.input.needsBind()).toBe(false);
    expect(h.input.getBindings().axes.roll).toBe(2);
    layoutA.buttons[0] = true;
    h.sample();
    expect(h.input.isArmed()).toBe(true);
  });

  it("resets detection when the replacement pad reports a new axis count", () => {
    const h = harness();
    const blank = snap({
      mapping: "",
      axes: [0, 0, 0, 0, 0, 0, 0, 0],
      buttons: Array(18).fill(false),
    });
    h.setPads([blank]);
    h.sample();
    h.advance(700);
    blank.buttons[0] = true;
    h.sample();
    expect(h.input.isArmed()).toBe(false);

    const layoutA = snap({
      mapping: "",
      axes: [0, 0, 0, -1, 0, -1],
      buttons: Array(18).fill(false),
      timestamp: 2,
    });
    h.setPads([layoutA]);
    h.sample();
    h.advance(900);
    h.sample();
    layoutA.axes = [0, 0, 0, 0.5, 0, -1];
    h.sample();
    expect(h.input.needsBind()).toBe(false);
    expect(h.input.getBindings().axes.roll).toBe(2);
  });
});

describe("N20 slow trigger travel", () => {
  it("confirms layout A after a slow L2 press from rest", () => {
    let current = snap({ mapping: "", axes: [...A], buttons: [false, false, false, false] });
    const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
      store: null,
      readPad: () => current,
    });
    input.sample(0.016);
    for (let step = 1; step <= 18; step++) {
      const axes = [...A];
      axes[3] = -1 + (2 * step) / 18;
      current = { ...current, axes };
      input.sample(0.016);
    }
    expect(input.needsBind()).toBe(false);
    expect(input.getBindings().axes.roll).toBe(2);
  });
});

describe("F42 and F3-29 per-pad layout cache", () => {
  it("keeps the DS4 layout when another pad connects and disconnects", () => {
    const ds4 = snap({ mapping: "", axes: [...A], buttons: [false, false, false, false], index: 0 });
    const other = snap({ id: "Generic pad", mapping: "standard", axes: [0, 0, 0, 0], index: 1 });
    const h = harness();
    h.setPads([ds4]);
    h.sample();
    ds4.axes = [0, 0, 0, 0.5, 0, -1];
    h.sample();
    ds4.axes = [...A];
    h.sample();
    expect(h.input.needsBind()).toBe(false);

    h.setPads([ds4, other]);
    h.fire("gamepadconnected", other);
    h.sample();
    expect(h.input.needsBind()).toBe(false);
    expect(h.input.getBindings().axes.roll).toBe(2);

    h.setPads([ds4, null]);
    h.fire("gamepaddisconnected", other);
    h.sample();
    expect(h.input.needsBind()).toBe(false);
    expect(h.input.getBindings().axes.roll).toBe(2);
  });

  it("keeps index 1 armed when an identical DS4 on index 3 disconnects", () => {
    const left = snap({ mapping: "", axes: [...A], buttons: Array(18).fill(false), index: 1 });
    const right = snap({ mapping: "", axes: [...A], buttons: Array(18).fill(false), index: 3 });
    const h = harness();
    h.setPads([null, left, null, right]);
    h.sample();
    left.axes = [0, 0, 0, 0.5, 0, -1];
    h.sample();
    left.axes = [...A];
    h.sample();
    left.buttons[0] = true;
    h.sample();
    left.buttons[0] = false;
    h.sample();
    expect(h.input.isArmed()).toBe(true);

    h.setPads([null, left, null, null]);
    h.fire("gamepaddisconnected", right);
    h.sample();
    expect(h.input.isArmed()).toBe(true);
    expect(h.input.needsBind()).toBe(false);
    expect(h.input.getOsdHint() ?? "").not.toContain("BIND AXES");
    expect(h.input.getBindings().axes.roll).toBe(2);
  });
});

describe("F34b reset during a loss drops the layout", () => {
  it("does not arm layout B on the old layout A after Reset inside the grace period", () => {
    let current = snap({ mapping: "", axes: [...A], buttons: [false, false, false, false] });
    let now = 0;
    const target = new EventTarget();
    const input = new InputManager(defaultSettings(), target as unknown as Window, {
      store: null,
      readPad: () => current,
      now: () => now,
    });
    input.sample(0.001);
    current = snap({ mapping: "", axes: [0, 0, 0, 0.5, 0, -1], buttons: [false, false, false, false] });
    input.sample(0.001);
    current = snap({ mapping: "", axes: [...A], buttons: [false, false, false, false] });
    input.sample(0.001);
    current = snap({ mapping: "", axes: [...A], buttons: [true, false, false, false] });
    input.sample(0.001);
    current = snap({ mapping: "", axes: [...A], buttons: [false, false, false, false] });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    current = { connected: false, id: "", mapping: "", axes: [], buttons: [], timestamp: 0, index: -1 };
    now = 100;
    input.sample(0.001);
    const reset = new Event("keydown");
    Object.defineProperty(reset, "code", { value: "Backspace" });
    Object.defineProperty(reset, "repeat", { value: false });
    target.dispatchEvent(reset);
    input.sample(0.001);
    expect(input.isArmed()).toBe(false);

    current = snap({ mapping: "", axes: [...B], buttons: [false, false, false, false] });
    now = 150;
    input.sample(0.001);
    current = snap({ mapping: "", axes: [...B], buttons: [true, false, false, false] });
    input.sample(0.001);
    expect(input.needsBind()).toBe(true);
    expect(input.isArmed()).toBe(false);
  });
});

describe("N21 neutral throttle", () => {
  for (const mode of ["center-zero", "full-range", "center-hover", "incremental"] as ThrottleMode[]) {
    it(`outputs throttle 0 while unconfirmed in ${mode}`, () => {
      const settings = defaultSettings();
      settings.throttleMode = mode;
      let current = snap({ mapping: "", axes: [0.8, -0.9, 0.7, 0, 0.6, 0], buttons: [false, false, false, false] });
      const input = new InputManager(settings, { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
        store: null,
        readPad: () => current,
      });
      const command = input.sample(0.001);
      expect(input.needsBind()).toBe(true);
      expect(command.throttle).toBe(0);
      expect(command.roll).toBe(0);
    });
  }
});
