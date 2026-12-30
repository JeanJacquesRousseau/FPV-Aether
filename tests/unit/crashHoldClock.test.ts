import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { EnvironmentModel } from "../../src/environment/environment";
import { resetInputState } from "../../src/input/bindings";
import { InputManager } from "../../src/input/inputManager";
import { defaultSettings } from "../../src/input/settings";
import type { RawGamepadSnapshot } from "../../src/input/types";
import { AetherPhysicsV1Model } from "../../src/physics/aetherPhysicsV1";
import { qFromEuler } from "../../src/physics/ref/math";
import type { CollisionHit, CollisionWorld, FlightInputs, Vec3 } from "../../src/physics/types";
import { PHYSICS_DT, SimulationLoop } from "../../src/sim/loop";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

beforeEach(() => resetInputState());

class GroundHitWorld implements CollisionWorld {
  getGroundDown(): number | null {
    return 0;
  }
  getGroundHeight(): number {
    return 0;
  }
  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    if (direction.z <= 0) return null;
    const distance = -origin.z;
    if (distance > maxDistance) return null;
    return {
      point: { x: origin.x, y: origin.y, z: 0 },
      normal: { x: 0, y: 0, z: -1 },
      distance: Math.max(0, distance),
      surface: "terrain",
    };
  }
}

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

function key(code: string, type: "keydown" | "keyup"): Event {
  const event = new Event(type);
  Object.defineProperty(event, "code", { value: code });
  Object.defineProperty(event, "repeat", { value: false });
  Object.defineProperty(event, "preventDefault", { value: () => undefined });
  return event;
}

function makeInput(source: "pad" | "keyboard") {
  const keys = new EventTarget();
  let current: RawGamepadSnapshot =
    source === "pad"
      ? pad()
      : { connected: false, id: "", mapping: "", axes: [], buttons: [], timestamp: 0, index: -1 };
  const input = new InputManager(defaultSettings(), keys as unknown as Window, {
    store: null,
    readPad: () => current,
  });
  input.sample(0.001);
  const arm = () => {
    if (source === "pad") {
      current = pad({ buttons: [true, false, false, false] });
      input.sample(0.001);
      current = pad({ buttons: [false, false, false, false] });
      input.sample(0.001);
    } else {
      keys.dispatchEvent(key("Space", "keydown"));
      input.sample(0.001);
      keys.dispatchEvent(key("Space", "keyup"));
      input.sample(0.001);
    }
  };
  return { input, arm };
}

function command(armed: boolean, throttle: number, env: EnvironmentModel): FlightInputs {
  return { throttle, roll: 0, pitch: 0, yaw: 0, armed, environment: env };
}

function expectClocksMatch(model: AetherPhysicsV1Model, env: EnvironmentModel): void {
  // Physics samples the environment at the start of the step, then advances sim.time.
  // After the step returns, the clocks differ by at most that one step.
  expect(Math.abs(env.state.timeS - model.getState().time)).toBeLessThanOrEqual(PHYSICS_DT + 1e-9);
}

function crashIntoGround(model: AetherPhysicsV1Model, world: GroundHitWorld, env: EnvironmentModel): void {
  const sim = model.getSimulator();
  sim.body.s.p = { x: 0, y: 0, z: -4 };
  sim.body.s.v = { x: 0, y: 0, z: 12 };
  sim.body.s.q = qFromEuler(Math.PI, 0, 0);
  sim.body.s.w = { x: 0, y: 0, z: 0 };
  sim.crash.rtpActive = false;
  for (let i = 0; i < 4000; i++) {
    model.step(command(true, 0, env), PHYSICS_DT, world);
    if (model.getCrashHint()?.startsWith("CRASH")) return;
  }
  throw new Error("craft did not crash");
}

function liftOff(model: AetherPhysicsV1Model, world: GroundHitWorld, env: EnvironmentModel): void {
  model.placeOnGround(world, { position: { x: 0, y: 0, z: -0.2 }, yawRad: 0 });
  const sim = model.getSimulator();
  sim.body.s.w = { x: 0, y: 0, z: 0 };
  sim.crash.reset();
  const z0 = model.getState().position.z;
  for (let i = 0; i < 1500; i++) model.step(command(true, 1, env), PHYSICS_DT, world);
  expect(model.getState().armed).toBe(true);
  expect(z0 - model.getState().position.z).toBeGreaterThan(0.05);
  expectClocksMatch(model, env);
}

describe("F13-6 crash hold keeps the environment clock", () => {
  for (const source of ["pad", "keyboard"] as const) {
    for (const mode of ["acro", "normal", "sport"] as const) {
      for (const holdS of [3, 30]) {
        it(`${source} ${mode} re-arms after a ${holdS}s crash hold`, () => {
          const { input, arm } = makeInput(source);
          const env = new EnvironmentModel();
          const model = new AetherPhysicsV1Model();
          const world = new GroundHitWorld();
          model.init(dji(), { position: { x: 0, y: 0, z: -2 }, yawRad: 0 });
          model.setFlightMode(mode);
          input.setFlightMode(mode);
          arm();
          expect(input.isArmed()).toBe(true);
          const sim = model.getSimulator();
          sim.world = model.getContactModel().collisionQuery?.(world) ?? null;
          sim.placeOnGround(0, 0, 0);
          model.step(command(true, 0, env), PHYSICS_DT, world);
          expect(model.getState().armed).toBe(true);

          crashIntoGround(model, world, env);
          input.setArmed(false);
          const heldAt = model.getState().time;
          const steps = Math.round(holdS / PHYSICS_DT);
          for (let i = 0; i < steps; i++) {
            input.sample(PHYSICS_DT);
            model.step(command(input.isArmed(), 0, env), PHYSICS_DT, world);
            expect(model.getState().armed).toBe(false);
          }
          expect(model.getState().time - heldAt).toBeCloseTo(holdS, 3);
          expectClocksMatch(model, env);
          expect(model.getCrashHint()).toMatch(/^CRASH/);

          arm();
          expect(input.isArmed()).toBe(true);
          model.step(command(true, 0, env), PHYSICS_DT, world);
          expect(model.getState().armed).toBe(false);
          expectClocksMatch(model, env);
          liftOff(model, world, env);
        }, 60_000);
      }
    }
  }

  it("pause for 5s then resume keeps the clocks together and can lift off", () => {
    const env = new EnvironmentModel();
    const model = new AetherPhysicsV1Model();
    const world = new GroundHitWorld();
    model.init(dji(), { position: { x: 0, y: 0, z: -0.2 }, yawRad: 0 });
    model.setFlightMode("acro");
    model.placeOnGround(world, { position: { x: 0, y: 0, z: -0.2 }, yawRad: 0 });
    const loop = new SimulationLoop(model, world);
    const fly = (armed: boolean, throttle: number) => command(armed, throttle, env);
    for (let i = 0; i < 200; i++) loop.advance(PHYSICS_DT, () => fly(true, 0.7));
    const pausedSim = model.getState().time;
    const pausedEnv = env.state.timeS;
    // Pause stops physics. Wall time passing must not open a sample gap.
    expect(Math.abs(pausedEnv - pausedSim)).toBeLessThanOrEqual(PHYSICS_DT + 1e-9);
    for (let i = 0; i < 500; i++) loop.advance(PHYSICS_DT, () => fly(true, 1));
    expect(model.getState().time).toBeGreaterThan(pausedSim + 0.4);
    expectClocksMatch(model, env);
    expect(-model.getState().position.z).toBeGreaterThan(0.2);
  });

  it("hidden-tab catch-up never throws and keeps the clocks together", () => {
    const env = new EnvironmentModel();
    const model = new AetherPhysicsV1Model();
    const world = new GroundHitWorld();
    model.init(dji(), { position: { x: 0, y: 0, z: -0.2 }, yawRad: 0 });
    model.setFlightMode("normal");
    model.placeOnGround(world, { position: { x: 0, y: 0, z: -0.2 }, yawRad: 0 });
    const loop = new SimulationLoop(model, world, { maxStepsPerFrame: 250 });
    loop.advance(0.05, () => command(true, 0.6, env));
    expect(() => loop.advance(2, () => command(true, 1, env))).not.toThrow();
    expectClocksMatch(model, env);
    const z0 = model.getState().position.z;
    for (let i = 0; i < 800; i++) loop.advance(PHYSICS_DT, () => command(true, 1, env));
    expect(z0 - model.getState().position.z).toBeGreaterThan(0.05);
    expectClocksMatch(model, env);
  });

  it("a multi-second sample gap and a backwards reset do not throw", () => {
    const env = new EnvironmentModel();
    const pos = { x: 0, y: 0, z: -2 };
    env.sample(0, pos);
    expect(() => env.sample(3, pos)).not.toThrow();
    expect(env.state.timeS).toBeCloseTo(3, 6);
    expect(() => env.sample(0, pos)).not.toThrow();
    expect(env.state.timeS).toBeCloseTo(0, 6);
  });
});
