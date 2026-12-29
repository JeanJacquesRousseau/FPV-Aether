import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { findAircraft, parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { EnvironmentModel } from "../../src/environment/environment";
import { configForPreset } from "../../src/environment/presetsUi";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";
import { FlatWorld } from "../../src/physics/flatWorld";
import { PlaceholderQuadModel } from "../../src/physics/placeholderQuad";
import type { FlightInputs, RigidBodyState } from "../../src/physics/types";
import { PHYSICS_DT, SimulationLoop } from "../../src/sim/loop";
import { defaultSettings } from "../../src/input/settings";
import { InputManager } from "../../src/input/inputManager";
import type { RawGamepadSnapshot } from "../../src/input/types";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function aircraft() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  return catalog.aircraft.find((item) => item.id === "generic-5-freestyle")!;
}

function run(steps: number, pauseAt: number | null): RigidBodyState {
  const model = new PlaceholderQuadModel();
  model.init(aircraft(), { position: { x: 0, y: 0, z: -1.2 }, yawRad: 0 });
  const env = new EnvironmentModel(configForPreset("windy", ENVIRONMENT_LOCATIONS["test-field"]), undefined, 11);
  const loop = new SimulationLoop(model, new FlatWorld(0));
  let paused = false;
  for (let i = 0; i < steps; i++) {
    if (pauseAt !== null && i === pauseAt) paused = true;
    if (pauseAt !== null && i === pauseAt + 40) paused = false;
    if (paused) continue;
    const t = loop.getCurrentState().time;
    const inputs: FlightInputs = {
      throttle: 0.42,
      roll: Math.sin(t * 4) * 0.3,
      pitch: Math.cos(t * 3) * 0.2,
      yaw: 0.1,
      armed: t > 0.02,
      environment: env,
    };
    loop.advance(PHYSICS_DT, () => inputs);
  }
  return loop.getCurrentState();
}

describe("pause determinism", () => {
  it("matches an unpaused run with the same inputs after pause and resume", () => {
    const continuous = run(400, null);
    const paused = run(440, 180);
    expect(paused.time).toBe(continuous.time);
    expect(paused.position).toEqual(continuous.position);
    expect(paused.velocity).toEqual(continuous.velocity);
    expect(paused.orientation).toEqual(continuous.orientation);
  });
});

function pad(partial: Partial<RawGamepadSnapshot> = {}): RawGamepadSnapshot {
  return {
    connected: true,
    id: "Wireless Controller (Vendor: 054c Product: 09cc)",
    mapping: standardMapping(),
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 18 }, () => false),
    timestamp: 1,
    index: 0,
    ...partial,
  };
}

function standardMapping(): string {
  return "standard";
}

beforeEach(() => resetInputState());

describe("pause failsafe", () => {
  it("does not enter RX-loss failsafe while intentionally paused", () => {
    let current = pad({ timestamp: 1 });
    let now = 0;
    const listeners: Record<string, (event: { gamepad: { id: string; index: number } }) => void> = {};
    const target = {
      addEventListener(type: string, listener: (event: { gamepad: { id: string; index: number } }) => void) {
        listeners[type] = listener;
      },
      removeEventListener() {},
    } as unknown as Window;
    const input = new InputManager(defaultSettings(), target, {
      store: null,
      readPad: () => current,
      now: () => now,
    });
    current = pad({ timestamp: 2, axes: [0, 1, 0, 0] });
    now = 16;
    input.sample(0.001);
    current = pad({ timestamp: 3, axes: [0, 1, 0, 0], buttons: buttonsWith(0) });
    now = 32;
    input.sample(0.001);
    expect(input.isArmed()).toBe(true);

    input.setPaused(true);
    input.setMenuCaptured(true);
    const lostId = current.id;
    current = {
      connected: false,
      id: "",
      mapping: "",
      axes: [],
      buttons: [],
      timestamp: 0,
      index: -1,
    };
    listeners.gamepaddisconnected?.({ gamepad: { id: lostId, index: 0 } });
    for (let i = 0; i < 500; i++) {
      now += 1;
      input.sample(0.001);
      input.pollMenu(now);
    }
    now += 1100;
    input.sample(0.001);
    expect(input.isFailsafe()).toBe(false);
    expect(input.isArmed()).toBe(true);
  });
});

function buttonsWith(index: number): boolean[] {
  const buttons = Array.from({ length: 18 }, () => false);
  buttons[index] = true;
  return buttons;
}
