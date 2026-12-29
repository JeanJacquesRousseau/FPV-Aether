import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../../src/data/aircraftCatalog";
import { CALM_ENVIRONMENT } from "../../../src/environment/calm";
import { AetherPhysicsV1Model } from "../../../src/physics/aetherPhysicsV1";
import { InterimContactModel } from "../../../src/physics/contactModel";
import { NedCollisionWorld } from "../../../src/physics/nedWorld";
import { PlaceholderQuadModel } from "../../../src/physics/placeholderQuad";
import type { CollisionHit, CollisionWorld, FlightInputs, Vec3 } from "../../../src/physics/types";
import { PHYSICS_DT } from "../../../src/sim/loop";
import { TestFieldWorld } from "../../../src/world/testField";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function installCanvasStub(): void {
  if (typeof globalThis.document !== "undefined") return;
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      fillRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      stroke() {},
      strokeRect() {},
    }),
  };
  (globalThis as { document?: unknown }).document = {
    createElement: () => canvas,
  };
}

function catalogCraft(id: string) {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  const craft = catalog.aircraft.find((item) => item.id === id);
  if (!craft) throw new Error(`missing ${id}`);
  return craft;
}

function idleInputs(): FlightInputs {
  return {
    throttle: 0,
    roll: 0,
    pitch: 0,
    yaw: 0,
    armed: false,
    environment: CALM_ENVIRONMENT,
  };
}

class CountingWorld implements CollisionWorld {
  queries = 0;
  constructor(private readonly inner: CollisionWorld) {}
  getGroundDown(north: number, east: number): number | null {
    return this.inner.getGroundDown?.(north, east) ?? this.inner.getGroundHeight?.(north, east) ?? null;
  }
  getGroundHeight(north: number, east: number): number {
    return this.getGroundDown(north, east) ?? 0;
  }
  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    this.queries += 1;
    return this.inner.queryCollision(origin, direction, maxDistance);
  }
  waterLevelAt(north: number, east: number): number | null {
    return this.inner.waterLevelAt?.(north, east) ?? null;
  }
}

class CeilingWorld implements CollisionWorld {
  queries = 0;
  constructor(private readonly ceilingAltM: number) {}
  getGroundDown(): number | null {
    return 0;
  }
  getGroundHeight(): number {
    return 0;
  }
  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    this.queries += 1;
    if (direction.z >= -1e-9) return null;
    const ceilingDown = -this.ceilingAltM;
    const t = (ceilingDown - origin.z) / direction.z;
    if (t < 0 || t > maxDistance) return null;
    return {
      point: {
        x: origin.x + direction.x * t,
        y: origin.y + direction.y * t,
        z: ceilingDown,
      },
      normal: { x: 0, y: 0, z: 1 },
      distance: t,
    };
  }
}

async function loadTestField(): Promise<NedCollisionWorld> {
  installCanvasStub();
  const world = new TestFieldWorld();
  const scene = new THREE.Scene();
  await world.load({
    scene,
    camera: new THREE.PerspectiveCamera(),
    renderer: {} as THREE.WebGLRenderer,
  });
  world.getRoot().updateMatrixWorld(true);
  return new NedCollisionWorld(world);
}

describe("interim contact model", () => {
  let field: NedCollisionWorld;

  beforeAll(async () => {
    field = await loadTestField();
  });

  it("stops the Nazgul near the QA box and gate-post points", () => {
    const nazgul = catalogCraft("iflight-nazgul-evoque-f5-v3");
    const model = new AetherPhysicsV1Model();
    model.init(nazgul, { position: { x: 26, y: -10, z: -1 }, yawRad: 0 });

    const boxWorld = new CountingWorld(field);
    model.reset({ position: { x: 26, y: -10, z: -1 }, yawRad: 0 });
    let queriesBefore = boxWorld.queries;
    for (let i = 0; i < 400; i++) {
      model.getSimulator().body.s.v = { x: 5, y: 0, z: 0 };
      model.step(idleInputs(), PHYSICS_DT, boxWorld);
      expect(boxWorld.queries).toBeGreaterThan(queriesBefore);
      queriesBefore = boxWorld.queries;
    }
    const boxStop = model.getState().position;
    expect(boxStop.x).toBeGreaterThan(26.6);
    expect(boxStop.x).toBeLessThan(26.9);
    expect(boxStop.x).toBeCloseTo(26.781, 1);

    const placeholder = new PlaceholderQuadModel();
    placeholder.init(nazgul, { position: { x: 26, y: -10, z: -1 }, yawRad: 0 });
    for (let i = 0; i < 400; i++) {
      placeholder.step(
        { ...idleInputs(), armed: true, throttle: 0.27, pitch: 0.15 },
        PHYSICS_DT,
        field,
      );
    }

    model.reset({ position: { x: 16, y: 1.3, z: -1 }, yawRad: 0 });
    for (let i = 0; i < 500; i++) {
      model.getSimulator().body.s.v = { x: 5, y: 0, z: 0 };
      model.step(idleInputs(), PHYSICS_DT, field);
    }
    const postStop = model.getState().position;
    expect(postStop.x).toBeGreaterThan(17.6);
    expect(postStop.x).toBeLessThan(17.95);
    expect(postStop.x).toBeCloseTo(17.791, 1);
  });

  it("holds the craft below a synthetic 2.2 m ceiling", () => {
    const nazgul = catalogCraft("iflight-nazgul-evoque-f5-v3");
    const ceiling = new CeilingWorld(2.2);
    const model = new AetherPhysicsV1Model(new InterimContactModel());
    model.init(nazgul, { position: { x: 0, y: 0, z: -1 }, yawRad: 0 });
    for (let i = 0; i < 400; i++) {
      model.getSimulator().body.s.v = { x: 0, y: 0, z: -5 };
      model.step(idleInputs(), PHYSICS_DT, ceiling);
      expect(ceiling.queries).toBeGreaterThan(i);
    }
    const altitude = -model.getState().position.z;
    expect(altitude).toBeLessThan(2.2);
    expect(altitude).toBeGreaterThan(1.9);
  });

  it("queries collision at least once on a stationary step", () => {
    const nazgul = catalogCraft("iflight-nazgul-evoque-f5-v3");
    const counted = new CountingWorld(field);
    const model = new AetherPhysicsV1Model();
    model.init(nazgul, { position: { x: 0, y: 0, z: -1 }, yawRad: 0 });
    model.step(idleInputs(), PHYSICS_DT, counted);
    expect(counted.queries).toBeGreaterThanOrEqual(1);
  });
});
