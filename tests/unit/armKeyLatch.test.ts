import { describe, expect, it } from "vitest";
import { KeyboardInput } from "../../src/input/keyboard";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import { resetInputState } from "../../src/input/bindings";
import { beforeEach } from "vitest";

function keyEvent(type: "keydown" | "keyup", code: string, repeat = false): Event {
  const event = new Event(type);
  Object.defineProperty(event, "code", { value: code });
  Object.defineProperty(event, "repeat", { value: repeat });
  Object.defineProperty(event, "preventDefault", { value: () => undefined });
  return event;
}

beforeEach(() => resetInputState());

describe("keyboard arm edge latch", () => {
  it("latches Space on keydown and consumes the edge once", () => {
    const target = new EventTarget();
    const keyboard = new KeyboardInput(target as unknown as Window);
    target.dispatchEvent(keyEvent("keydown", "Space"));
    expect(keyboard.sample().armPressed).toBe(true);
    expect(keyboard.sample().armPressed).toBe(false);
    keyboard.dispose();
  });

  it("ignores auto-repeat so a held Space cannot toggle twice", () => {
    const target = new EventTarget();
    const keyboard = new KeyboardInput(target as unknown as Window);
    target.dispatchEvent(keyEvent("keydown", "Space"));
    target.dispatchEvent(keyEvent("keydown", "Space", true));
    target.dispatchEvent(keyEvent("keydown", "Space", true));
    expect(keyboard.sample().armPressed).toBe(true);
    expect(keyboard.sample().armPressed).toBe(false);
    keyboard.dispose();
  });

  it("keeps a restored edge until the next consume", () => {
    const target = new EventTarget();
    const keyboard = new KeyboardInput(target as unknown as Window);
    target.dispatchEvent(keyEvent("keydown", "Space"));
    expect(keyboard.sample().armPressed).toBe(true);
    keyboard.restoreArmEdge();
    expect(keyboard.sample().armPressed).toBe(true);
    expect(keyboard.sample().armPressed).toBe(false);
    keyboard.dispose();
  });

  it("arms on the sample after keydown and stays armed while Space is held", () => {
    const target = new EventTarget();
    const none = {
      connected: false,
      id: "",
      mapping: "",
      axes: [] as number[],
      buttons: [] as boolean[],
      timestamp: 0,
      index: -1,
    };
    const input = new InputManager(defaultSettings(), target as unknown as Window, {
      store: null,
      readPad: () => none,
    });
    input.sample(0.001);
    target.dispatchEvent(keyEvent("keydown", "Space"));
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    target.dispatchEvent(keyEvent("keydown", "Space", true));
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
    target.dispatchEvent(keyEvent("keyup", "Space"));
    input.sample(0.001);
    target.dispatchEvent(keyEvent("keydown", "Space"));
    input.sample(0.001);
    expect(input.isArmed()).toBe(false);
  });
});
