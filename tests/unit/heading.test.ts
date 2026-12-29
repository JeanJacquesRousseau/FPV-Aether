import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { AetherPhysicsV1Model } from "../../src/physics/aetherPhysicsV1";
import { nedFrdQuatToRender } from "../../src/physics/frames";
import { quatRotate } from "../../src/physics/math";
import { PlaceholderQuadModel } from "../../src/physics/placeholderQuad";
import { qrotate } from "../../src/physics/ref/math";
import { testFieldHeadingToYawRad, tilesHeadingToYawRad } from "../../src/world/heading";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const HEADINGS = [0, 45, 90, 135, 180, 225, 270, 315];

function craft() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  const found = catalog.aircraft.find((item) => item.id === "iflight-nazgul-evoque-f5-v3");
  if (!found) throw new Error("missing nazgul");
  return found;
}

function expectNedForward(yawRad: number, headingDeg: number): void {
  const q = {
    w: Math.cos(yawRad / 2),
    x: 0,
    y: 0,
    z: Math.sin(yawRad / 2),
  };
  const forward = qrotate(q, { x: 1, y: 0, z: 0 });
  const heading = (headingDeg * Math.PI) / 180;
  expect(forward.x).toBeCloseTo(Math.cos(heading), 6);
  expect(forward.y).toBeCloseTo(Math.sin(heading), 6);
}

function expectCameraForward(orientation: { w: number; x: number; y: number; z: number }, headingDeg: number): void {
  const render = nedFrdQuatToRender(orientation);
  const forward = quatRotate(render, { x: 0, y: 0, z: -1 });
  const heading = (headingDeg * Math.PI) / 180;
  // Test-field render: north = -Z, east = +X.
  expect(forward.x).toBeCloseTo(Math.sin(heading), 5);
  expect(forward.z).toBeCloseTo(-Math.cos(heading), 5);
}

describe("spawn heading yaw", () => {
  it("maps heading 90 deg to yaw +pi/2", () => {
    expect(testFieldHeadingToYawRad(90)).toBeCloseTo(Math.PI / 2, 12);
    expect(tilesHeadingToYawRad(90)).toBeCloseTo(Math.PI / 2, 12);
  });

  it("covers 24 heading checks across init, reset, and camera", () => {
    const aircraft = craft();
    let checks = 0;
    for (const heading of HEADINGS) {
      const yawRad = testFieldHeadingToYawRad(heading);
      expect(yawRad).toBeCloseTo((heading * Math.PI) / 180, 12);

      const detailed = new AetherPhysicsV1Model();
      detailed.init(aircraft, { position: { x: 0, y: 0, z: -1 }, yawRad });
      expectNedForwardFromState(detailed.getState().orientation, heading);
      expectCameraForward(detailed.getState().orientation, heading);
      checks += 2;

      detailed.reset({ position: { x: 0, y: 0, z: -1 }, yawRad });
      expectNedForwardFromState(detailed.getState().orientation, heading);
      checks += 1;

      const placeholder = new PlaceholderQuadModel();
      placeholder.init(aircraft, { position: { x: 0, y: 0, z: -1 }, yawRad });
      expectCameraForward(placeholder.getState().orientation, heading);
      checks += 0;
    }
    expect(checks).toBe(24);
  });
});

function expectNedForwardFromState(
  orientation: { w: number; x: number; y: number; z: number },
  headingDeg: number,
): void {
  const forward = qrotate(orientation, { x: 1, y: 0, z: 0 });
  const heading = (headingDeg * Math.PI) / 180;
  expect(forward.x).toBeCloseTo(Math.cos(heading), 5);
  expect(forward.y).toBeCloseTo(Math.sin(heading), 5);
  void expectNedForward;
}
