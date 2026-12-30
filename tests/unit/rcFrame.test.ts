import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import { KeyboardInput } from "../../src/input/keyboard";
import { CalibrationSession } from "../../src/input/calibration";
import { STANDARD_BINDINGS } from "../../src/input/bindings";
import { resolveInputConfig, composedInvert } from "../../src/input/resolve";
import { processAxis, throttleFromAxis } from "../../src/input/mapping";
import type { RawGamepadSnapshot } from "../../src/input/types";
import { FlatWorld } from "../../src/physics/flatWorld";
import { quatRotate } from "../../src/physics/math";
import { PlaceholderQuadModel } from "../../src/physics/placeholderQuad";
import { PHYSICS_DT } from "../../src/sim/loop";
import { resetInputState } from "../../src/input/bindings";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const fakeWindow = { addEventListener() {}, removeEventListener() {} } as unknown as Window;

function pad(partial: Partial<RawGamepadSnapshot> = {}): RawGamepadSnapshot {
  return {
    connected: true,
    id: "Wireless Controller (Vendor: 054c Product: 09cc)",
    mapping: "standard",
    axes: [0, 0, 0, 0],
    buttons: [false, false, false, false],
    timestamp: 1,
    index: 0,
    ...partial,
  };
}

function memoryStore() {
  const data: Record<string, string> = {};
  return {
    getItem(key: string) {
      return data[key] ?? null;
    },
    setItem(key: string, value: string) {
      data[key] = value;
    },
  };
}

function aircraft() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  return catalog.aircraft.find((item) => item.id === "generic-5-freestyle")!;
}

function bodyRates(command: { roll: number; pitch: number; yaw: number }) {
  const model = new PlaceholderQuadModel();
  model.init(aircraft(), { position: { x: 0, y: 0, z: -2 }, yawRad: 0 });
  for (let i = 0; i < 40; i++) {
    model.step(
      {
        throttle: 0.4,
        roll: command.roll,
        pitch: command.pitch,
        yaw: command.yaw,
        armed: true,
        environment: CALM_ENVIRONMENT,
      },
      PHYSICS_DT,
      new FlatWorld(0),
    );
  }
  return model.getState();
}

beforeEach(() => resetInputState());

describe("canonical RC frame", () => {
  const rows: Array<{
    name: string;
    command: { roll: number; pitch: number; yaw: number };
    check: (state: ReturnType<typeof bodyRates>) => void;
  }> = [
    {
      name: "roll right",
      command: { roll: 1, pitch: 0, yaw: 0 },
      check: (state) => expect(state.angularVelocity.x).toBeGreaterThan(0),
    },
    {
      name: "roll left",
      command: { roll: -1, pitch: 0, yaw: 0 },
      check: (state) => expect(state.angularVelocity.x).toBeLessThan(0),
    },
    {
      name: "pitch forward nose down",
      command: { roll: 0, pitch: 1, yaw: 0 },
      check: (state) => {
        expect(state.angularVelocity.y).toBeLessThan(0);
        const nose = quatRotate(state.orientation, { x: 1, y: 0, z: 0 });
        expect(nose.z).toBeGreaterThan(0);
      },
    },
    {
      name: "pitch back nose up",
      command: { roll: 0, pitch: -1, yaw: 0 },
      check: (state) => {
        expect(state.angularVelocity.y).toBeGreaterThan(0);
        const nose = quatRotate(state.orientation, { x: 1, y: 0, z: 0 });
        expect(nose.z).toBeLessThan(0);
      },
    },
    {
      name: "yaw right",
      command: { roll: 0, pitch: 0, yaw: 1 },
      check: (state) => expect(state.angularVelocity.z).toBeGreaterThan(0),
    },
    {
      name: "yaw left",
      command: { roll: 0, pitch: 0, yaw: -1 },
      check: (state) => expect(state.angularVelocity.z).toBeLessThan(0),
    },
  ];

  for (const row of rows) {
    it(`maps ${row.name} to the matching body-rate sign`, () => {
      row.check(bodyRates(row.command));
    });
  }

  it("F1: bind wizard pitch back is canonical -1 and pitch forward is +1", () => {
    const session = new CalibrationSession();
    const rest = pad({ axes: [0, 0, 0, 0] });
    session.startBind(rest, STANDARD_BINDINGS);
    session.observeBind(pad({ axes: [0.9, 0, 0, 0] }));
    session.observeBind(pad({ axes: [0, 0, 0, 0] }));
    session.observeBind(pad({ axes: [0, -0.9, 0, 0] }));
    session.observeBind(pad({ axes: [0, 0, 0, 0] }));
    session.observeBind(pad({ axes: [0, 0, 0.9, 0] }));
    session.observeBind(pad({ axes: [0, 0, 0, 0] }));
    session.observeBind(pad({ axes: [0, 0, 0, 0.9] })); // pitch back
    session.observeBind(pad({ axes: [0, 0, 0, 0] }));

    const back = processAxis(0.9, { min: -1, center: 0, max: 1 }, { deadzone: 0, expo: 0, invert: session.bindings.invert.pitch });
    const forward = processAxis(-0.9, { min: -1, center: 0, max: 1 }, { deadzone: 0, expo: 0, invert: session.bindings.invert.pitch });
    expect(back).toBeLessThan(0);
    expect(forward).toBeGreaterThan(0);
  });

  it("F10: keyboard W is pitch forward / nose down", () => {
    const keys = new KeyboardInput(fakeWindow);
    const held = new Set<string>();
    const target = {
      addEventListener(type: string, listener: (event: KeyboardEvent) => void) {
        if (type === "keydown") {
          (target as { down?: typeof listener }).down = listener;
        }
      },
      removeEventListener() {},
    };
    void keys;
    const keyboard = new KeyboardInput(target as unknown as Window);
    (target as { down?: (event: KeyboardEvent) => void }).down?.({ code: "KeyW", repeat: false, preventDefault() {} } as KeyboardEvent);
    expect(keyboard.sample().pitch).toBe(1);
    const state = bodyRates({ roll: 0, pitch: 1, yaw: 0 });
    const nose = quatRotate(state.orientation, { x: 1, y: 0, z: 0 });
    expect(nose.z).toBeGreaterThan(0);
    held.clear();
  });

  it("F3: user invert and button overrides always apply", () => {
    const settings = defaultSettings();
    settings.axes.roll.invert = true;
    settings.buttons.arm = 9;
    let current = pad({ axes: [0, 1, 0.8, 0], buttons: Array.from({ length: 10 }, () => false) });
    const input = new InputManager(settings, fakeWindow, { store: memoryStore(), readPad: () => current });
    let command = input.sample(0.001);
    expect(command.roll).toBeLessThan(0);

    current = pad({
      axes: [0, 1, 0, 0],
      buttons: Array.from({ length: 10 }, (_, index) => index === 9),
    });
    command = input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    current = pad({ axes: [0, 1, 0, 0], buttons: Array.from({ length: 10 }, () => false) });
    input.sample(0.001);
    current = pad({
      axes: [0, 1, 0, 0],
      buttons: Array.from({ length: 10 }, (_, index) => index === 0),
    });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
  });

  it("F6: unknown empty mapping cannot arm until Bind axes is saved", () => {
    const store = memoryStore();
    let current = pad({
      id: "Unknown Controller",
      mapping: "",
      axes: [0, 1, 0, 0],
      buttons: [false, false, false, false],
    });
    const input = new InputManager(defaultSettings(), fakeWindow, { store, readPad: () => current });
    input.sample(0.001);
    current = pad({
      id: "Unknown Controller",
      mapping: "",
      axes: [0, 1, 0, 0],
      buttons: [true, false, false, false],
    });
    input.sample(0.001);
    expect(input.isArmed()).toBe(false);
    expect(input.getArmBlockReason()).toBe("BIND AXES");

    store.setItem(
      "aether-fpv-gamepad-bindings-v1",
      JSON.stringify({
        "Unknown Controller": {
          axes: { yaw: 0, throttle: 1, roll: 2, pitch: 3 },
          invert: { throttle: true, yaw: false, pitch: true, roll: false },
          buttons: { arm: 0, reset: 1, camera: 2, debug: 8, rth: 3 },
        },
      }),
    );
    current = pad({
      id: "Unknown Controller",
      mapping: "",
      axes: [0, 1, 0, 0],
      buttons: [false, false, false, false],
    });
    input.sample(0.001);
    current = pad({
      id: "Unknown Controller",
      mapping: "",
      axes: [0, 1, 0, 0],
      buttons: [true, false, false, false],
    });
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);
  });

  it("resolves standard mapping into the canonical frame", () => {
    const settings = defaultSettings();
    const live = pad({ axes: [0.5, -1, 0.4, -0.7] });
    const resolved = resolveInputConfig(settings, live, null);
    const pitch = processAxis(live.axes[resolved.axes.pitch]!, settings.calibration.pitch, {
      ...settings.axes.pitch,
      invert: composedInvert(resolved.hardwareInvert.pitch, resolved.userInvert.pitch),
    });
    const throttleAxis = processAxis(live.axes[resolved.axes.throttle]!, settings.calibration.throttle, {
      ...settings.axes.throttle,
      invert: composedInvert(resolved.hardwareInvert.throttle, resolved.userInvert.throttle),
    });
    expect(pitch).toBeGreaterThan(0);
    expect(throttleFromAxis(throttleAxis, "center-zero")).toBeGreaterThan(0.9);
  });
});
