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

describe("DJI FPV catalog camera", () => {
  async function loadDji() {
    const { readFileSync } = await import("node:fs");
    const { dirname, join } = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const { parseAircraftCatalog } = await import("../../src/data/aircraftCatalog");
    const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const source = JSON.parse(readFileSync(join(root, "data/drone-catalog.json"), "utf8")) as {
      aircraft: Array<{ id: string; catalog: { rendering: { cameraMount: {
        positionM: [number, number, number];
        defaultUpTiltDeg: number;
        minTiltDeg: number;
        maxTiltDeg: number;
        renderFovHorizontalDeg: number;
        publishedFovDeg?: number;
        fovAxis?: "horizontal" | "vertical" | "diagonal";
        fovAspect?: number;
      } } } }>;
    };
    const craft = catalog.aircraft.find((item) => item.id === "dji-fpv")!;
    const mount = source.aircraft.find((item) => item.id === "dji-fpv")!.catalog.rendering.cameraMount;
    return { craft, mount };
  }

  it("builds the rig from catalog.rendering.cameraMount, including FOV axis and aspect", async () => {
    const { cameraConfigFromMount } = await import("../../src/render/cameras");
    const { craft, mount } = await loadDji();
    const config = cameraConfigFromMount(craft, null, null, craft.physics.geometry.wheelbaseM);
    expect(config.positionM).toEqual(mount.positionM);
    expect(config.uptiltDeg).toBe(mount.defaultUpTiltDeg);
    expect(config.minTiltDeg).toBe(mount.minTiltDeg);
    expect(config.maxTiltDeg).toBe(mount.maxTiltDeg);
    expect(config.fovAxis).toBe(mount.fovAxis ?? "horizontal");
    expect(config.fovDeg).toBe(mount.fovAxis === "diagonal" ? 150 : mount.renderFovHorizontalDeg);
    expect(config.fovHorizontalDeg).toBe(mount.renderFovHorizontalDeg);
    expect(config.fovAspect).toBe(mount.fovAspect ?? null);
    expect(cameraConfigFromMount(craft, mount.minTiltDeg - 30, null, 0.245).uptiltDeg).toBe(mount.minTiltDeg);
    expect(cameraConfigFromMount(craft, mount.maxTiltDeg + 30, null, 0.245).uptiltDeg).toBe(mount.maxTiltDeg);

    const aspect = 16 / 9;
    const rig = new CameraRig(aspect, config);
    expect(rig.fpv.fov).toBeGreaterThan(1);
    expect(config.positionM).toEqual([0, 0.008, -0.0955]);
  });

  it("holds the horizon in Normal and Sport and rolls with the body in Manual at ±30°", async () => {
    const { cameraConfigFromMount } = await import("../../src/render/cameras");
    const { craft } = await loadDji();
    const rig = new CameraRig(16 / 9, cameraConfigFromMount(craft, null, null, craft.physics.geometry.wheelbaseM));
    const body = new THREE.Object3D();

    const pose = (rollDeg: number) => {
      const yaw = quatFromYaw(0);
      const half = (rollDeg * Math.PI) / 180 / 2;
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
    };
    const rollOf = () => {
      rig.fpv.updateMatrixWorld(true);
      const worldQuat = new THREE.Quaternion();
      rig.fpv.getWorldQuaternion(worldQuat);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(worldQuat);
      return (Math.atan2(up.x, up.y) * 180) / Math.PI;
    };
    const pitchOf = () => {
      rig.fpv.updateMatrixWorld(true);
      const worldQuat = new THREE.Quaternion();
      rig.fpv.getWorldQuaternion(worldQuat);
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(worldQuat);
      return (Math.asin(THREE.MathUtils.clamp(forward.y, -1, 1)) * 180) / Math.PI;
    };

    for (const mode of ["normal", "sport", "acro"] as const) {
      for (const roll of [0, 30, -30]) {
        rig.setFlightMode(mode);
        rig.update(pose(roll), body, 1 / 60);
        expect(pitchOf()).toBeCloseTo(0, 5);
        if (mode === "acro") expect(rollOf()).toBeCloseTo(roll, 4);
        else expect(Math.abs(rollOf())).toBeLessThan(0.5);
      }
    }
  });
});
