import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { FlatWorld } from "../../src/physics/flatWorld";
import { PlaceholderQuadModel } from "../../src/physics/placeholderQuad";
import { beginFlight, shouldAdvanceFlight } from "../../src/sim/flightGate";
import { SimulationLoop } from "../../src/sim/loop";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function freestyle() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  const craft = catalog.aircraft.find((item) => item.id === "generic-5-freestyle");
  if (!craft) throw new Error("missing freestyle");
  return craft;
}

function spawnAtTenMetres() {
  const model = new PlaceholderQuadModel();
  const world = new FlatWorld(0);
  // NED: 10 m altitude is down = -10.
  model.init(freestyle(), { position: { x: 0, y: 0, z: -10 }, yawRad: 0 });
  const loop = new SimulationLoop(model, world);
  loop.syncFromModel();
  return { model, loop };
}

const idle = () => ({
  throttle: 0,
  roll: 0,
  pitch: 0,
  yaw: 0,
  armed: false,
  environment: CALM_ENVIRONMENT,
});

describe("F3-13 menu freeze", () => {
  it("keeps altitude 10 m after 4 s in the menu, matching a direct Fly", () => {
    const waited = spawnAtTenMetres();
    for (let i = 0; i < 240; i++) {
      if (shouldAdvanceFlight(false, true)) waited.loop.advance(1 / 60, idle);
    }
    expect(waited.model.getState().position.z).toBeCloseTo(-10, 2);
    expect(waited.model.getState().velocity).toEqual({ x: 0, y: 0, z: 0 });

    beginFlight(waited.loop);
    const atFly = waited.loop.getInterpolatedState();
    expect(atFly.position.z).toBeGreaterThanOrEqual(-10.01);
    expect(atFly.position.z).toBeLessThanOrEqual(-9.99);
    expect(atFly.time).toBe(0);
    expect(atFly.velocity).toEqual({ x: 0, y: 0, z: 0 });

    const direct = spawnAtTenMetres();
    beginFlight(direct.loop);
    const directFly = direct.loop.getInterpolatedState();
    expect(directFly.position.z).toBeCloseTo(atFly.position.z, 5);
    expect(directFly.velocity).toEqual(atFly.velocity);
    expect(directFly.time).toBe(atFly.time);
  });

  it("holds Cabarete-style flight while location tiles or streamed collision are not ready", () => {
    const held = spawnAtTenMetres();
    beginFlight(held.loop);
    for (let i = 0; i < 240; i++) {
      if (shouldAdvanceFlight(true, false)) held.loop.advance(1 / 60, idle);
    }
    expect(held.model.getState().position.z).toBeCloseTo(-10, 2);
    expect(held.model.getState().velocity).toEqual({ x: 0, y: 0, z: 0 });
    expect(shouldAdvanceFlight(true, false)).toBe(false);
    expect(shouldAdvanceFlight(false, true)).toBe(false);
    expect(shouldAdvanceFlight(true, true)).toBe(true);
  });

  it("would fall if the menu advanced physics, which is the bug this gate prevents", () => {
    const fallen = spawnAtTenMetres();
    for (let i = 0; i < 240; i++) fallen.loop.advance(1 / 60, idle);
    expect(fallen.model.getState().position.z).toBeGreaterThan(-9);
  });
});
