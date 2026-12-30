import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../../src/data/aircraftCatalog";
import { CALM_ENVIRONMENT } from "../../../src/environment/calm";
import { AetherPhysicsV1Model } from "../../../src/physics/aetherPhysicsV1";
import type { CollisionHit, CollisionWorld, FlightInputs, Vec3 } from "../../../src/physics/types";
import { PHYSICS_DT } from "../../../src/sim/loop";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../../src/data/locationsCatalog";
import { GeodataWorld } from "../../../src/world/geodataWorld";
import { applyReleaseSpawns } from "../../../src/release/profile";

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
    for (let i = 0; i < 40 && model.getCrashHint() !== "CRASH: WATER"; i++) {
      model.step(inputs(false), PHYSICS_DT, world);
    }
    expect(model.getCrashHint()).toBe("CRASH: WATER");
    expect(model.getState().armed).toBe(false);
  });

  it("crashes the DJI FPV on Malecón shoreline water with surface water", async () => {
    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const path = url.replace(/^https?:\/\/[^/]+/, "").replace(/^\//, "");
      try {
        return new Response(readFileSync(join(root, "public", path)), { status: 200 });
      } catch {
        return new Response("missing", { status: 404 });
      }
    }) as typeof fetch;

    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const craft = catalog.aircraft.find((item) => item.id === "dji-fpv");
    if (!craft) throw new Error("missing dji-fpv");
    const locations = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = applyReleaseSpawns(locations.locations.find((item) => item.id === "puerto-plata")!);
    const world = new GeodataWorld(location, "pp-malecon-promenade");
    await world.load({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      renderer: {} as THREE.WebGLRenderer,
    });
    const spawn = world.respawn("pp-malecon-promenade");
    let water: { x: number; y: number } | null = null;
    for (let radius = 20; radius <= 500 && !water; radius += 20) {
      for (let north = spawn.position.x - radius; north <= spawn.position.x + radius && !water; north += 20) {
        for (let east = spawn.position.y - radius; east <= spawn.position.y + radius && !water; east += 20) {
          world.setStreamingFocus({ x: north, y: east, z: spawn.position.z }, { x: 0, y: 0, z: 0 });
          world.update(new THREE.PerspectiveCamera());
          const sample = world.sampleGround(north, east);
          if (sample.loaded && sample.water) water = { x: north, y: east };
        }
      }
    }
    expect(water).not.toBeNull();
    const sample = world.sampleGround(water!.x, water!.y);
    expect(sample.loaded && sample.water).toBe(true);

    const waterAlt = world.waterLevelAt(water!.x, water!.y);
    expect(waterAlt).not.toBeNull();
    const surfaceDown = -waterAlt!;
    const radius = Math.max(0.04, craft.physics.geometry.wheelbaseM / 2);

    for (const heightM of [10, 50, 100]) {
      const hover = new AetherPhysicsV1Model();
      hover.init(craft, { position: { x: water!.x, y: water!.y, z: surfaceDown - heightM }, yawRad: 0 });
      for (let i = 0; i < 20; i++) hover.step(inputs(false), PHYSICS_DT, world);
      expect(hover.getCrashHint(), `hover ${heightM} m`).toBeNull();
    }

    const crossing = new AetherPhysicsV1Model();
    crossing.init(craft, { position: { x: spawn.position.x, y: spawn.position.y, z: surfaceDown - 44 }, yawRad: 0 });
    crossing.overrideState({
      ...crossing.getState(),
      position: { x: water!.x, y: water!.y, z: surfaceDown - 44 },
      velocity: { x: 8, y: 0, z: 0 },
    });
    crossing.step(inputs(true), PHYSICS_DT, world);
    expect(crossing.getCrashHint()).toBeNull();

    const model = new AetherPhysicsV1Model();
    model.init(craft, { position: { x: water!.x, y: water!.y, z: surfaceDown - radius - 0.5 }, yawRad: 0 });
    model.overrideState({
      ...model.getState(),
      position: { x: water!.x, y: water!.y, z: surfaceDown - radius - 0.5 },
      velocity: { x: 0, y: 0, z: 6 },
      armed: true,
    });
    let crashed = false;
    for (let i = 0; i < 400 && !crashed; i++) {
      model.step(inputs(true), PHYSICS_DT, world);
      crashed = model.getCrashHint() === "CRASH: WATER";
    }
    expect(crashed).toBe(true);
    expect(model.getState().armed).toBe(false);
    expect(model.getState().velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(model.getTelemetry().motorOmega.every((omega) => omega === 0)).toBe(true);
    world.unload();
  });
});
