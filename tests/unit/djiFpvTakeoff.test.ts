import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { throttleFromAxis } from "../../src/input/mapping";
import { AetherPhysicsV1Model } from "../../src/physics/aetherPhysicsV1";
import { FlatWorld } from "../../src/physics/flatWorld";
import type { FlightInputs } from "../../src/physics/types";
import { hoverThrottle, loadCatalogCraft } from "./physics/helpers";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function dji() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  const craft = catalog.aircraft.find((item) => item.id === "dji-fpv");
  if (!craft) throw new Error("missing dji-fpv");
  return craft;
}

function fly(mode: "normal" | "acro", throttle: number, steps = 2000) {
  const model = new AetherPhysicsV1Model();
  model.init(dji(), { position: { x: 0, y: 0, z: -0.2 }, yawRad: 0 });
  model.setFlightMode(mode);
  const world = new FlatWorld(0);
  const inputs: FlightInputs = { throttle, roll: 0, pitch: 0, yaw: 0, armed: true, environment: CALM_ENVIRONMENT };
  for (let i = 0; i < steps; i++) model.step(inputs, 0.001, world);
  return model;
}

describe("DJI FPV takeoff", () => {
  it("hovers near 0.58 in Manual and lifts off from the ground", () => {
    const hover = hoverThrottle(loadCatalogCraft("dji-fpv"), "acro", true);
    expect(hover).toBeGreaterThan(0.52);
    expect(hover).toBeLessThan(0.64);
    expect(throttleFromAxis(0, "center-hover", 0.58)).toBeCloseTo(0.58, 5);
    expect(throttleFromAxis(1, "center-hover", 0.58)).toBeCloseTo(1, 5);
    expect(throttleFromAxis(-1, "center-hover", 0.58)).toBeCloseTo(0, 5);

    const lifted = fly("acro", 0.58, 4000);
    expect(lifted.getCrashHint()).toBeNull();
    expect(lifted.getState().onGround).toBe(false);
    expect(-lifted.getState().position.z).toBeGreaterThan(0.4);

    const normal = fly("normal", 0.58);
    expect(normal.getCrashHint()).toBeNull();
    expect(normal.getState().onGround).toBe(false);
    expect(-normal.getState().position.z).toBeGreaterThan(0.4);
  });
});
