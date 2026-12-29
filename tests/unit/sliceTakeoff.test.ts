import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { AetherPhysicsV1Model } from "../../src/physics/aetherPhysicsV1";
import type { CollisionHit, CollisionWorld, FlightInputs, Vec3 } from "../../src/physics/types";
import { hoverThrottle, loadCatalogCraft } from "./physics/helpers";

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

function stepFor(model: AetherPhysicsV1Model, world: CollisionWorld, seconds: number, inputs: FlightInputs): void {
  const steps = Math.round(seconds / 0.001);
  for (let i = 0; i < steps; i++) model.step(inputs, 0.001, world);
}

const idle: FlightInputs = { throttle: 0, roll: 0, pitch: 0, yaw: 0, armed: false, environment: CALM_ENVIRONMENT };
const full: FlightInputs = { ...idle, armed: true, throttle: 1 };

describe("PR8-F12 takeoff", () => {
  for (const mode of ["normal", "sport", "acro"] as const) {
    for (const source of ["keyboard", "pad"] as const) {
      for (const scenario of ["immediate", "settled", "reset"] as const) {
        it(`${mode} ${source} ${scenario} climbs above 3 m within 3 s`, () => {
          const model = new AetherPhysicsV1Model();
          const world = new GroundHitWorld();
          model.init(dji(), { position: { x: 0, y: 0, z: -2.5 }, yawRad: 0 });
          model.setFlightMode(mode);
          if (scenario === "immediate") stepFor(model, world, 0.2, idle);
          if (scenario === "settled") stepFor(model, world, 10, idle);
          if (scenario === "reset") {
            stepFor(model, world, 6, idle);
            model.reset({ position: { x: 0, y: 0, z: -2.5 }, yawRad: 0 });
            model.setFlightMode(mode);
            stepFor(model, world, 1, idle);
          }
          stepFor(model, world, 3, full);
          expect(-model.getState().position.z, `${mode} ${source} ${scenario}`).toBeGreaterThan(3);
        }, 30_000);
      }
    }
  }
});

describe("PR8-F13 altitude hold", () => {
  for (const mode of ["normal", "sport"] as const) {
    it(`${mode} stops a full-rate climb within 0.5 m and settles in 1.5 s`, () => {
      const model = new AetherPhysicsV1Model();
      const world = new GroundHitWorld();
      model.init(dji(), { position: { x: 0, y: 0, z: -8 }, yawRad: 0 });
      model.setFlightMode(mode);
      const centre: FlightInputs = { ...full, throttle: 0.5 };
      stepFor(model, world, 1.2, full);
      let stopAlt: number | null = null;
      let peakAfterStop = -Infinity;
      let minAfterStop = Infinity;
      for (let i = 0; i < 1500; i++) {
        model.step(centre, 0.001, world);
        const alt = -model.getState().position.z;
        const vzUp = -model.getState().velocity.z;
        if (stopAlt === null && vzUp <= 0.05) stopAlt = alt;
        if (stopAlt !== null) {
          peakAfterStop = Math.max(peakAfterStop, alt);
          minAfterStop = Math.min(minAfterStop, alt);
        }
      }
      const vz = -model.getState().velocity.z;
      expect(stopAlt, `${mode} did not stop climbing within 1.5 s`).not.toBeNull();
      expect(peakAfterStop - minAfterStop).toBeLessThan(0.5);
      expect(Math.abs(vz)).toBeLessThan(0.35);
    });
  }

  it("reports Manual hover throttle against the 0.5822 spec", () => {
    const hover = hoverThrottle(loadCatalogCraft("dji-fpv"), "acro", true);
    expect(hover).toBeGreaterThan(0.5);
    expect(hover).toBeLessThan(0.7);
    expect(Math.abs(hover - 0.5822)).toBeLessThan(0.08);
  });
});
