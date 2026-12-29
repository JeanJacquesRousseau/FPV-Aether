import { describe, expect, it } from "vitest";
import { CameraRig, cameraConfigFromAircraft, clampCameraTilt } from "../../src/render/cameras";
import * as THREE from "three";
import { quatFromYaw } from "../../src/physics/math";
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

describe("DJI FPV gimbal mode", () => {
  function rolledState() {
    const yaw = quatFromYaw(0);
    // 30 deg roll about body +X, composed onto a level north-facing pose.
    const half = (30 * Math.PI) / 180 / 2;
    const roll = { w: Math.cos(half), x: Math.sin(half), y: 0, z: 0 };
    return {
      position: { x: 0, y: 0, z: -10 },
      velocity: { x: 0, y: 0, z: 0 },
      orientation: {
        w: yaw.w * roll.w - yaw.x * roll.x - yaw.y * roll.y - yaw.z * roll.z,
        x: yaw.w * roll.x + yaw.x * roll.w + yaw.y * roll.z - yaw.z * roll.y,
        y: yaw.w * roll.y - yaw.x * roll.z + yaw.y * roll.w + yaw.z * roll.x,
        z: yaw.w * roll.z + yaw.x * roll.y - yaw.y * roll.x + yaw.z * roll.w,
      },
      angularVelocity: { x: 0, y: 0, z: 0 },
      armed: true,
      throttle: 0.4,
      time: 0,
      onGround: false,
    };
  }

  function cameraRollDeg(rig: CameraRig): number {
    rig.fpv.updateMatrixWorld(true);
    const worldQuat = new THREE.Quaternion();
    rig.fpv.getWorldQuaternion(worldQuat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(worldQuat);
    return (Math.atan2(up.x, up.y) * 180) / Math.PI;
  }

  it("keeps the horizon level in Normal and Sport, and rolls with the body in Manual", () => {
    const config = cameraConfigFromAircraft(
      { ...djiCamera, minTiltDeg: -50, maxTiltDeg: 58, fovHorizontalDeg: 150 },
      0,
      150,
      0.2,
    );
    const rig = new CameraRig(16 / 9, config);
    const craft = new THREE.Object3D();
    const state = rolledState();

    rig.setFlightMode("normal");
    rig.update(state, craft, 1 / 60);
    expect(Math.abs(cameraRollDeg(rig))).toBeLessThan(2);

    rig.setFlightMode("sport");
    rig.update(state, craft, 1 / 60);
    expect(Math.abs(cameraRollDeg(rig))).toBeLessThan(2);

    rig.setFlightMode("acro");
    rig.update(state, craft, 1 / 60);
    expect(Math.abs(cameraRollDeg(rig))).toBeGreaterThan(15);
  });
});
