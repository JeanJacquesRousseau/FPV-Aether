import * as THREE from "three";
import type { AircraftCamera } from "../data/aircraftCatalog";
import { applyNedPose } from "../coords/nedRender";
import type { RenderBasis } from "../physics/frames";
import type { RigidBodyState } from "../physics/types";

export type CameraMode = "fpv" | "chase";

export interface CameraRigConfig {
  uptiltDeg: number;
  fovHorizontalDeg: number;
  positionM: [number, number, number];
  minTiltDeg: number;
  maxTiltDeg: number;
  stabilized: boolean;
  mountType: AircraftCamera["mountType"];
  nearM: number;
}

export function clampCameraTilt(uptiltDeg: number, minTiltDeg: number, maxTiltDeg: number): number {
  return Math.min(maxTiltDeg, Math.max(minTiltDeg, uptiltDeg));
}

export function horizontalToVerticalFov(fovHorizontalDeg: number, aspect: number): number {
  const horizontal = (fovHorizontalDeg * Math.PI) / 180;
  const vertical = 2 * Math.atan(Math.tan(horizontal / 2) / Math.max(aspect, 0.1));
  return (vertical * 180) / Math.PI;
}

export function cameraConfigFromAircraft(
  camera: AircraftCamera,
  overrideTiltDeg: number | null,
  overrideFovDeg: number | null,
  wheelbaseM: number,
): CameraRigConfig {
  const uptiltDeg = clampCameraTilt(
    overrideTiltDeg ?? camera.uptiltDeg,
    camera.minTiltDeg,
    camera.maxTiltDeg,
  );
  return {
    uptiltDeg,
    fovHorizontalDeg: overrideFovDeg ?? camera.fovHorizontalDeg,
    positionM: camera.positionM,
    minTiltDeg: camera.minTiltDeg,
    maxTiltDeg: camera.maxTiltDeg,
    stabilized: camera.stabilized,
    mountType: camera.mountType,
    nearM: Math.min(0.02, Math.max(0.005, wheelbaseM * 0.04)),
  };
}

/**
 * FPV camera uses the catalog mount. Fixed cameras stay parented to the airframe.
 * Stabilized gimbals keep the horizon level while following yaw and user tilt.
 * Chase camera is a smoothed third-person follow, toggled separately.
 */
export class CameraRig {
  readonly fpv: THREE.PerspectiveCamera;
  readonly chase: THREE.PerspectiveCamera;
  mode: CameraMode = "fpv";
  private config: CameraRigConfig;
  private chaseBack = 2.2;
  private chaseUp = 0.7;
  private readonly chasePosition = new THREE.Vector3(0, 2, 4);
  private readonly lookTarget = new THREE.Vector3();
  private chasePrimed = false;
  private readonly worldOffset = new THREE.Vector3();
  private readonly yawOnly = new THREE.Quaternion();
  private readonly tilt = new THREE.Quaternion();
  private flightMode = "normal";

  /** DJI FPV Manual locks gimbal tilt to the body. Normal and Sport keep the horizon level. */
  setFlightMode(mode: string): void {
    this.flightMode = mode;
  }

  setRenderBasis(_basis: RenderBasis): void {
    // Worlds render through applyNedPose; the catalog basis hook stays for callers.
  }

  constructor(aspect: number, config: CameraRigConfig) {
    this.config = config;
    this.fpv = new THREE.PerspectiveCamera(60, aspect, config.nearM, 20000);
    this.chase = new THREE.PerspectiveCamera(60, aspect, 0.05, 20000);
    this.applyProjection(aspect);
  }

  setConfig(config: CameraRigConfig): void {
    this.config = config;
    this.fpv.near = config.nearM;
    this.fpv.updateProjectionMatrix();
    this.applyProjection(this.fpv.aspect);
  }

  /** Keep the airframe readable in chase view, including 65 mm whoops. */
  setChaseFrame(frameSizeM: number): void {
    this.chaseBack = Math.max(0.85, frameSizeM * 9);
    this.chaseUp = Math.max(0.28, frameSizeM * 2.8);
    this.chasePrimed = false;
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
  }

  setAspect(aspect: number): void {
    this.applyProjection(aspect);
  }

  setFar(far: number): void {
    this.fpv.far = far;
    this.chase.far = far;
    this.fpv.updateProjectionMatrix();
    this.chase.updateProjectionMatrix();
  }

  toggle(): void {
    this.mode = this.mode === "fpv" ? "chase" : "fpv";
  }

  active(): THREE.PerspectiveCamera {
    return this.mode === "fpv" ? this.fpv : this.chase;
  }

  update(state: RigidBodyState, aircraft: THREE.Object3D, frameDt: number): void {
    applyNedPose(aircraft, { position: state.position, orientation: state.orientation });
    aircraft.updateMatrixWorld(true);

    const tiltRad = (this.config.uptiltDeg * Math.PI) / 180;
    this.worldOffset.set(this.config.positionM[0], this.config.positionM[1], this.config.positionM[2]);

    const bodyLocked = this.flightMode === "acro" || this.flightMode === "manual";
    if (!bodyLocked && this.config.stabilized && this.config.mountType !== "fixed") {
      if (this.fpv.parent) this.fpv.parent.remove(this.fpv);
      this.worldOffset.applyQuaternion(aircraft.quaternion);
      this.fpv.position.copy(aircraft.position).add(this.worldOffset);
      const euler = new THREE.Euler().setFromQuaternion(aircraft.quaternion, "YXZ");
      this.yawOnly.setFromAxisAngle(new THREE.Vector3(0, 1, 0), euler.y);
      this.tilt.setFromAxisAngle(new THREE.Vector3(1, 0, 0), tiltRad);
      this.fpv.quaternion.copy(this.yawOnly).multiply(this.tilt);
    } else {
      this.fpv.position.set(this.config.positionM[0], this.config.positionM[1], this.config.positionM[2]);
      this.fpv.rotation.set(tiltRad, 0, 0);
      if (this.fpv.parent !== aircraft) aircraft.add(this.fpv);
    }

    const back = new THREE.Vector3(0, this.chaseUp, this.chaseBack).applyQuaternion(aircraft.quaternion);
    const desired = aircraft.position.clone().add(back);
    if (!this.chasePrimed) {
      this.chasePosition.copy(desired);
      this.chasePrimed = true;
    } else {
      const blend = 1 - Math.exp(-6 * frameDt);
      this.chasePosition.lerp(desired, blend);
    }
    this.chase.position.copy(this.chasePosition);
    this.lookTarget.copy(aircraft.position);
    this.chase.lookAt(this.lookTarget);
    this.chase.up.set(0, 1, 0);
  }

  private applyProjection(aspect: number): void {
    this.fpv.aspect = aspect;
    this.fpv.fov = horizontalToVerticalFov(this.config.fovHorizontalDeg, aspect);
    this.fpv.updateProjectionMatrix();
    // Chase stays readable. Matching a 155° FPV lens makes a 5-inch quad a few pixels wide.
    this.chase.aspect = aspect;
    this.chase.fov = horizontalToVerticalFov(60, aspect);
    this.chase.updateProjectionMatrix();
  }
}
