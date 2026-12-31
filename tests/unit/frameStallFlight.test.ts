import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { resetInputState } from "../../src/input/bindings";
import { InputManager } from "../../src/input/inputManager";
import { defaultSettings } from "../../src/input/settings";
import type { RawGamepadSnapshot } from "../../src/input/types";
import { AetherPhysicsV1Model } from "../../src/physics/aetherPhysicsV1";
import { FlatWorld } from "../../src/physics/flatWorld";
import { PHYSICS_DT, SimulationLoop } from "../../src/sim/loop";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

beforeEach(() => resetInputState());

function dji() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  const craft = catalog.aircraft.find((item) => item.id === "dji-fpv");
  if (!craft) throw new Error("missing dji-fpv");
  return craft;
}

function pad(partial: Partial<RawGamepadSnapshot> = {}): RawGamepadSnapshot {
  return {
    connected: true,
    id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
    mapping: "standard",
    axes: [0, 1, 0, 0],
    buttons: [false, false, false, false],
    timestamp: 1,
    index: 0,
    ...partial,
  };
}

function flyThroughStall(kind: "keyboard" | "pad" | "keyboard-with-listed-pad", stallMs: number): void {
  const clock = { now: 0 };
  let current: RawGamepadSnapshot =
    kind === "keyboard"
      ? { connected: false, id: "", mapping: "", axes: [], buttons: [], timestamp: 0, index: -1 }
      : pad();
  const keys = new EventTarget();
  const input = new InputManager(defaultSettings(), keys as unknown as Window, {
    store: null,
    readPad: () => current,
    now: () => clock.now,
  });
  input.sample(PHYSICS_DT);
  if (kind !== "pad") {
    const arm = new Event("keydown");
    Object.defineProperty(arm, "code", { value: "Space" });
    Object.defineProperty(arm, "repeat", { value: false });
    keys.dispatchEvent(arm);
    input.sample(PHYSICS_DT);
    const climb = new Event("keydown");
    Object.defineProperty(climb, "code", { value: "KeyR" });
    Object.defineProperty(climb, "repeat", { value: false });
    keys.dispatchEvent(climb);
  } else {
    current = pad({ axes: [0, 1, 0, 0], buttons: [true, false, false, false] });
    input.sample(PHYSICS_DT);
    current = pad({ axes: [0, -1, 0, 0], timestamp: 2 });
  }
  expect(input.isArmed()).toBe(true);

  const model = new AetherPhysicsV1Model();
  model.init(dji(), { position: { x: 0, y: 0, z: -4 }, yawRad: 0 });
  model.setFlightMode("acro");
  const loop = new SimulationLoop(model, new FlatWorld(0));
  const sample = () => {
    clock.now += 16;
    const command = input.sample(PHYSICS_DT);
    return {
      throttle: Math.max(command.throttle, 0.7),
      roll: command.roll,
      pitch: command.pitch,
      yaw: command.yaw,
      armed: input.isArmed(),
      environment: CALM_ENVIRONMENT,
    };
  };
  for (let i = 0; i < 30; i++) loop.advance(0.016, sample);
  const before = loop.getInterpolatedState();
  clock.now += stallMs;
  const steps = loop.advance(stallMs / 1000, sample);
  const after = loop.getInterpolatedState();
  expect(input.isArmed()).toBe(true);
  expect(input.isFailsafe()).toBe(false);
  expect(steps).toBeLessThanOrEqual(loop.maxStepsPerFrame);
  expect(Number.isFinite(after.position.z)).toBe(true);
  expect(Math.hypot(after.velocity.x, after.velocity.y, after.velocity.z)).toBeLessThan(40);
  expect(-after.position.z).toBeGreaterThan(-before.position.z - 1);
}

describe("frame stalls do not failsafe", () => {
  for (const kind of ["keyboard", "pad", "keyboard-with-listed-pad"] as const) {
    for (const stallMs of [500, 1500, 3000]) {
      it(`${kind} stays flying through a ${stallMs} ms stall`, () => {
        flyThroughStall(kind, stallMs);
      });
    }
  }

  it("keyboard can still arm after a 1.5 s stall on the first flight frames", () => {
    const clock = { now: 0 };
    const keys = new EventTarget();
    const none: RawGamepadSnapshot = {
      connected: false,
      id: "",
      mapping: "",
      axes: [],
      buttons: [],
      timestamp: 0,
      index: -1,
    };
    const input = new InputManager(defaultSettings(), keys as unknown as Window, {
      store: null,
      readPad: () => none,
      now: () => clock.now,
    });
    input.sample(PHYSICS_DT);
    clock.now += 1500;
    input.sample(PHYSICS_DT);
    const arm = new Event("keydown");
    Object.defineProperty(arm, "code", { value: "Space" });
    Object.defineProperty(arm, "repeat", { value: false });
    keys.dispatchEvent(arm);
    input.sample(PHYSICS_DT);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
  });

  it("a listed DualShock 4 can still arm after a 1.5 s stall", () => {
    const clock = { now: 0 };
    let current = pad();
    const input = new InputManager(defaultSettings(), { addEventListener() {}, removeEventListener() {} } as unknown as Window, {
      store: null,
      readPad: () => current,
      now: () => clock.now,
    });
    input.sample(PHYSICS_DT);
    clock.now += 1500;
    current = pad({ timestamp: 2 });
    input.sample(PHYSICS_DT);
    current = pad({ buttons: [true, false, false, false], timestamp: 3 });
    input.sample(PHYSICS_DT);
    current = pad({ timestamp: 4 });
    input.sample(PHYSICS_DT);
    expect(input.isArmed()).toBe(true);
    expect(input.isFailsafe()).toBe(false);
  });
});
