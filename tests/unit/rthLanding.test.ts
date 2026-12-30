import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { AetherPhysicsV1Model } from "../../src/physics/aetherPhysicsV1";
import type { CollisionHit, CollisionWorld, FlightInputs, Vec3 } from "../../src/physics/types";
import { FailsafeRthController } from "../../src/sim/failsafeRth";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function dji() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  const craft = catalog.aircraft.find((item) => item.id === "dji-fpv");
  if (!craft) throw new Error("missing dji-fpv");
  return craft;
}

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

function flyHome(startNorth: number): { distanceM: number; landed: boolean } {
  const model = new AetherPhysicsV1Model();
  const world = new GroundHitWorld();
  const home = { x: 0, y: 0, z: -0.2 };
  model.init(dji(), { position: { ...home, x: startNorth, z: -25 }, yawRad: 0 });
  model.setFlightMode?.("sport");
  const controller = new FailsafeRthController();
  const route = [
    { x: 0, y: 0, z: -8 },
    { x: startNorth * 0.5, y: 0, z: -25 },
    { x: startNorth, y: 0, z: -25 },
  ];
  let landed = false;
  for (let i = 0; i < 90_000; i++) {
    const state = model.getState();
    const result = controller.step({
      dt: 0.001,
      armed: true,
      homeRecorded: true,
      gpsAvailable: true,
      linkLost: true,
      linkRestored: false,
      rthPressed: false,
      rthHeldS: 0,
      rthDown: false,
      flightMode: "sport",
      signalLostAction: "rth",
      rthAltitudeM: 30,
      state,
      home,
      route,
      world,
    });
    const override = result.override;
    const inputs: FlightInputs = {
      throttle: override?.throttle ?? 0.5,
      roll: override?.roll ?? 0,
      pitch: override?.pitch ?? 0,
      yaw: override?.yaw ?? 0,
      armed: true,
      environment: CALM_ENVIRONMENT,
    };
    model.step(inputs, 0.001, world);
    if (result.disarm || (model.getState().onGround && i > 4000)) {
      landed = model.getState().onGround;
      break;
    }
  }
  const end = model.getState();
  return { distanceM: Math.hypot(end.position.x - home.x, end.position.y - home.y), landed };
}

describe("failsafe RTH landing precision", () => {
  it("lands within 1.5 m of home from 40 m and 80 m", () => {
    const distances = [40, 80].map((start) => ({ start, ...flyHome(start) }));
    for (const result of distances) {
      expect(result.landed).toBe(true);
      expect(result.distanceM).toBeLessThanOrEqual(1.5);
    }
  }, 120_000);
});
