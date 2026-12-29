import { beforeEach, describe, expect, it } from "vitest";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import { stepIncrementalThrottle } from "../../src/input/mapping";
import { resetInputState } from "../../src/input/bindings";

const fakeWindow = {
  addEventListener(type: string, listener: (event: KeyboardEvent) => void) {
    if (type === "keydown") (fakeWindow as { down?: typeof listener }).down = listener;
    if (type === "keyup") (fakeWindow as { up?: typeof listener }).up = listener;
  },
  removeEventListener() {},
} as unknown as Window & {
  down?: (event: KeyboardEvent) => void;
  up?: (event: KeyboardEvent) => void;
};

beforeEach(() => resetInputState());

describe("incremental throttle", () => {
  it("F11: default incremental rate is 0.8/s", () => {
    expect(defaultSettings().incrementalRate).toBe(0.8);
    expect(stepIncrementalThrottle(0, 1, 0.5)).toBeCloseTo(0.4);
  });

  it("uses the configured incremental rate from settings", () => {
    const settings = defaultSettings();
    settings.throttleMode = "incremental";
    settings.incrementalRate = 0.8;
    const input = new InputManager(settings, fakeWindow, {
      store: null,
      readPad: () => ({
        connected: false,
        id: "",
        mapping: "",
        axes: [],
        buttons: [],
        timestamp: 0,
        index: -1,
      }),
    });
    fakeWindow.down?.({ code: "KeyR", repeat: false, preventDefault() {} } as KeyboardEvent);
    let throttle = 0;
    for (let i = 0; i < 500; i++) throttle = input.sample(0.001).throttle;
    expect(throttle).toBeCloseTo(0.4);
  });
});
