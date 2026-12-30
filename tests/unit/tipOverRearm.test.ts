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
import { qFromEuler } from "../../src/physics/ref/math";
import type { CollisionHit, CollisionWorld, FlightInputs, Vec3 } from "../../src/physics/types";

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
  input.setFlightMode("acro");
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

function tip(model: AetherPhysicsV1Model, world: GroundHitWorld, deg: number): void {
  const sim = model.getSimulator();
  sim.world = model.getContactModel().collisionQuery?.(world) ?? null;
  sim.placeOnGround(0, 0, 0);
  sim.body.s.q = qFromEuler((deg * Math.PI) / 180, 0, 0);
  sim.body.s.p = { ...sim.body.s.p, z: -0.09 };
  sim.contact.reset();
}

describe("F13-2 latched crash disarm", () => {
  for (const source of ["pad", "keyboard"] as const) {
    for (const deg of [70, 90, 110, 135]) {
      it(`${source} ${deg} deg stays disarmed until a new arm edge`, () => {
        const { input, arm } = makeInput(source);
        arm();
        expect(input.isArmed()).toBe(true);

        const model = new AetherPhysicsV1Model();
        const world = new GroundHitWorld();
        model.init(dji(), { position: { x: 0, y: 0, z: -0.2 }, yawRad: 0 });
        model.setFlightMode("acro");
        const upright = model.getSimulator();
        upright.world = model.getContactModel().collisionQuery?.(world) ?? null;
        upright.placeOnGround(0, 0, 0);
        model.step({ throttle: 0, roll: 0, pitch: 0, yaw: 0, armed: true, environment: CALM_ENVIRONMENT }, 0.001, world);
        expect(model.getState().armed).toBe(true);
        tip(model, world, deg);

        const command = (): FlightInputs => ({
          throttle: 0,
          roll: 0,
          pitch: 0,
          yaw: 0,
          armed: input.isArmed(),
          environment: CALM_ENVIRONMENT,
        });

        let disarmedAt: number | null = null;
        for (let i = 0; i < 4000; i++) {
          input.sample(0.001);
          model.step(command(), 0.001, world);
          if (!model.getState().armed && disarmedAt === null) disarmedAt = i;
          if (disarmedAt !== null) {
            expect(model.getState().armed, `${source} ${deg} re-armed while input stayed armed`).toBe(false);
            expect(model.getCrashHint()).toMatch(/^CRASH/);
            expect(model.getCrashHint()).not.toBe("BUMP");
          }
        }
        expect(disarmedAt, `${source} ${deg} never disarmed`).not.toBeNull();
        expect(input.isArmed()).toBe(true);
        expect(model.getTelemetry().motorOmega.every((omega) => omega === 0)).toBe(true);

        // Input must return to disarmed, then a fresh arm edge. A held level is not enough.
        input.setArmed(false);
        input.sample(0.001);
        model.step(command(), 0.001, world);
        expect(model.getState().armed).toBe(false);

        arm();
        model.step(command(), 0.001, world);
        expect(model.getState().armed).toBe(false);
        expect(model.refusedArmNotLevel()).toBe(true);
        input.setArmed(false);
        model.step(command(), 0.001, world);

        const sim = model.getSimulator();
        sim.placeOnGround(0, 0, 0);
        sim.body.s.w = { x: 0, y: 0, z: 0 };
        sim.body.s.v = { x: 0, y: 0, z: 0 };
        sim.crash.reset();
        arm();
        expect(input.isArmed()).toBe(true);
        model.step(command(), 0.001, world);
        expect(model.getState().armed).toBe(true);
        expect(model.getCrashHint() ?? "").not.toMatch(/^CRASH/);
      }, 20_000);
    }
  }
});
