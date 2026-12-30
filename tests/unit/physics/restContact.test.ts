import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import { parseAircraftCatalog, type AircraftDefinition } from "../../../src/data/aircraftCatalog";
import { CALM_ENVIRONMENT } from "../../../src/environment/calm";
import { AetherPhysicsV1Model } from "../../../src/physics/aetherPhysicsV1";
import { NedCollisionWorld } from "../../../src/physics/nedWorld";
import type { FlightInputs } from "../../../src/physics/types";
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
  (globalThis as { document?: unknown }).document = { createElement: () => canvas };
}

function activeAircraft(): AircraftDefinition[] {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  return catalog.aircraft.filter((craft) => craft.active);
}

function idle(): FlightInputs {
  return { throttle: 0, roll: 0, pitch: 0, yaw: 0, armed: false, environment: CALM_ENVIRONMENT };
}

async function loadField(): Promise<NedCollisionWorld> {
  installCanvasStub();
  const world = new TestFieldWorld();
  await world.load({
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    renderer: {} as THREE.WebGLRenderer,
  });
  world.getRoot().updateMatrixWorld(true);
  return new NedCollisionWorld(world);
}

describe("F4-22 resting contact", () => {
  let field: NedCollisionWorld;

  beforeAll(async () => {
    field = await loadField();
  });

  it("settles every active aircraft on flat ground and on the brown box", () => {
    const spots = [
      { name: "flat ground", position: { x: 100, y: 100, z: -2 } },
      { name: "brown box", position: { x: 28, y: -10, z: -5 } },
    ];
    let checks = 0;
    for (const craft of activeAircraft()) {
      for (const spot of spots) {
        const model = new AetherPhysicsV1Model();
        model.init(craft, { position: spot.position, yawRad: 0 });
        for (let i = 0; i < 2500; i++) {
          model.step(idle(), PHYSICS_DT, field);
          const state = model.getState();
          if (i > 800 && state.onGround && state.velocity.z === 0) break;
        }
        const state = model.getState();
        expect(state.velocity.z, `${craft.id} ${spot.name} vz`).toBe(0);
        expect(state.onGround, `${craft.id} ${spot.name} onGround`).toBe(true);
        checks += 1;
      }
    }
    expect(checks).toBe(44);
  }, 600_000);
});
