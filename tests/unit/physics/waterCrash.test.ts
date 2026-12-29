import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../../src/data/aircraftCatalog";
import { CALM_ENVIRONMENT } from "../../../src/environment/calm";
import { AetherPhysicsV1Model } from "../../../src/physics/aetherPhysicsV1";
import type { CollisionHit, CollisionWorld, FlightInputs, Vec3 } from "../../../src/physics/types";
import { PHYSICS_DT } from "../../../src/sim/loop";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function nazgul() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  const craft = catalog.aircraft.find((item) => item.id === "iflight-nazgul-evoque-f5-v3");
  if (!craft) throw new Error("missing nazgul");
  return craft;
}

function inputs(armed = true): FlightInputs {
  return {
    throttle: armed ? 0.4 : 0,
    roll: 0,
    pitch: 0,
    yaw: 0,
    armed,
    environment: CALM_ENVIRONMENT,
  };
}

class WaterLevelWorld implements CollisionWorld {
  constructor(private readonly waterAltM: number) {}
  getGroundDown(): number | null {
    return 0;
  }
  getGroundHeight(): number {
    return 0;
  }
  queryCollision(_origin: Vec3, _direction: Vec3, _maxDistance: number): CollisionHit | null {
    return null;
  }
  waterLevelAt(): number {
    return this.waterAltM;
  }
}

class WaterHitWorld implements CollisionWorld {
  getGroundDown(): number | null {
    return 0;
  }
  getGroundHeight(): number {
    return 0;
  }
  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    if (direction.z <= 0) return null;
    const t = (0 - origin.z) / direction.z;
    if (t < 0 || t > maxDistance) return null;
    return {
      point: { x: origin.x, y: origin.y, z: 0 },
      normal: { x: 0, y: 0, z: -1 },
      distance: t,
      surface: "water",
    };
  }
}

describe("QA F3-10 water crash", () => {
  it("crashes when the CG goes below waterLevelAt", () => {
    const model = new AetherPhysicsV1Model();
    model.init(nazgul(), { position: { x: 0, y: 0, z: 0.02 }, yawRad: 0 });
    const world = new WaterLevelWorld(0);
    model.step(inputs(true), PHYSICS_DT, world);
    expect(model.getCrashHint()).toBe("CRASH: WATER");
    expect(model.getState().armed).toBe(false);
    expect(model.getState().velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(model.getTelemetry().motorOmega.every((omega) => omega === 0)).toBe(true);
    const frozen = model.getState().position;
    model.step(inputs(true), PHYSICS_DT, world);
    expect(model.getState().position.z).toBeCloseTo(frozen.z, 9);
    expect(model.getState().position.x).toBeCloseTo(frozen.x, 9);
    expect(model.getState().position.y).toBeCloseTo(frozen.y, 9);
    expect(model.getCrashHint()).toBe("CRASH: WATER");
  });

  it("crashes when a contact hit is tagged water", () => {
    const model = new AetherPhysicsV1Model();
    model.init(nazgul(), { position: { x: 0, y: 0, z: -0.05 }, yawRad: 0 });
    const world = new WaterHitWorld();
    model.getSimulator().body.s.v = { x: 0, y: 0, z: 4 };
    model.step(inputs(false), PHYSICS_DT, world);
    expect(model.getCrashHint()).toBe("CRASH: WATER");
    expect(model.getState().armed).toBe(false);
  });

  it.skip("TODO: QA F3-10 water-point crash waits on PR #3 water flag, waterLevelAt, or a sea-level constant", () => {
    // This stack has no Test Field water, no waterLevelAt, and no sea-level constant.
    // When PR #3 lands, fly the Nazgul into the mapped water point and expect CRASH: WATER.
  });
});
