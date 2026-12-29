import { describe, expect, it } from "vitest";
import { cameraConfigFromAircraft, clampCameraTilt } from "../../src/render/cameras";
import type { AircraftCamera } from "../../src/data/aircraftCatalog";

const djiCamera: AircraftCamera = {
  node: "camera_mount",
  positionM: [0, 0.0064, -0.0592],
  uptiltDeg: 0,
  minTiltDeg: -85,
  maxTiltDeg: 80,
  mountType: "gimbal-1axis",
  stabilized: true,
  fovHorizontalDeg: 155,
  publishedFovDeg: 155,
  lenses: [{ name: "Main", publishedFovDeg: 155, fovHorizontalDeg: 155 }],
};

describe("camera tilt range", () => {
  it("allows DJI downward tilt and clamps to the catalog limits", () => {
    expect(clampCameraTilt(-90, -90, 60)).toBe(-90);
    expect(clampCameraTilt(-120, -90, 60)).toBe(-90);
    expect(clampCameraTilt(95, -85, 80)).toBe(80);
    expect(clampCameraTilt(-40, -85, 80)).toBe(-40);
  });

  it("builds a rig config that keeps negative gimbal tilt", () => {
    const config = cameraConfigFromAircraft(djiCamera, -50, null, 0.174);
    expect(config.uptiltDeg).toBe(-50);
    expect(config.minTiltDeg).toBe(-85);
    expect(config.maxTiltDeg).toBe(80);
    expect(config.stabilized).toBe(true);
    expect(config.positionM).toEqual([0, 0.0064, -0.0592]);
  });
});
