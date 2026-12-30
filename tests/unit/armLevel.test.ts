import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { AetherPhysicsV1Model } from "../../src/physics/aetherPhysicsV1";
import { qFromEuler } from "../../src/physics/ref/math";
import type { CollisionHit, CollisionWorld, FlightInputs, Vec3 } from "../../src/physics/types";
import { resolvePrompt } from "../../src/ui/osd/prompts";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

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
    return { point: { x: origin.x, y: origin.y, z: 0 }, normal: { x: 0, y: 0, z: -1 }, distance: Math.max(0, distance), surface: "terrain" };
  }
}

function dji() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  const craft = catalog.aircraft.find((item) => item.id === "dji-fpv");
  if (!craft) throw new Error("missing dji-fpv");
  return craft;
}

function command(armed: boolean): FlightInputs {
  return { throttle: 0, roll: 0, pitch: 0, yaw: 0, armed, environment: CALM_ENVIRONMENT };
}

function place(model: AetherPhysicsV1Model, world: GroundHitWorld, rollDeg: number): void {
  const sim = model.getSimulator();
  sim.world = model.getContactModel().collisionQuery?.(world) ?? null;
  sim.placeOnGround(0, 0, 0);
  sim.body.s.q = qFromEuler((rollDeg * Math.PI) / 180, 0, 0);
  sim.body.s.w = { x: 0, y: 0, z: 0 };
  sim.body.s.v = { x: 0, y: 0, z: 0 };
}

describe("level arming safety", () => {
  it("arms when the craft is upright", () => {
    const model = new AetherPhysicsV1Model();
    const world = new GroundHitWorld();
    model.init(dji(), { position: { x: 0, y: 0, z: -0.2 }, yawRad: 0 });
    place(model, world, 0);
    model.step(command(true), 0.001, world);
    expect(model.getState().armed).toBe(true);
    expect(model.refusedArmNotLevel()).toBe(false);
  });

  it("refuses to arm while inverted", () => {
    const model = new AetherPhysicsV1Model();
    const world = new GroundHitWorld();
    model.init(dji(), { position: { x: 0, y: 0, z: -0.2 }, yawRad: 0 });
    place(model, world, 180);
    model.step(command(true), 0.001, world);
    expect(model.getState().armed).toBe(false);
    expect(model.refusedArmNotLevel()).toBe(true);
  });

  it("arms after a reset returns the craft upright", () => {
    const model = new AetherPhysicsV1Model();
    const world = new GroundHitWorld();
    model.init(dji(), { position: { x: 0, y: 0, z: -0.2 }, yawRad: 0 });
    place(model, world, 180);
    model.step(command(true), 0.001, world);
    expect(model.getState().armed).toBe(false);
    model.step(command(false), 0.001, world);
    place(model, world, 0);
    model.step(command(true), 0.001, world);
    expect(model.getState().armed).toBe(true);
  });

  it("names the reset control in the not-level prompt", () => {
    expect(resolvePrompt({
      armed: false,
      crashed: false,
      crashHint: null,
      signalLost: false,
      weakSignal: false,
      controllerDisconnected: false,
      batteryBand: "ok",
      armHint: "NOT LEVEL|Aircraft not level — press ○ to reset",
      rth: false,
    })?.text).toBe("Aircraft not level — press ○ to reset");
  });
});
