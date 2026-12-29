import * as THREE from "three";
import type { RigidBodyState } from "../physics/types";

export type CameraMode = "fpv" | "chase";

export interface CameraRigConfig {
  uptiltDeg: number;
  fovHorizontalDeg: number;
}

/**
 * FPV camera is rigidly parented to the aircraft.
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

  constructor(aspect: number, config: CameraRigConfig) {
    this.config = config;
    this.fpv = new THREE.PerspectiveCamera(60, aspect, 0.05, 20000);
    this.chase = new THREE.PerspectiveCamera(60, aspect, 0.05, 20000);
    this.applyProjection(aspect);
  }

  setConfig(config: CameraRigConfig): void {
    this.config = config;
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
    aircraft.position.set(state.position.x, state.position.y, state.position.z);
    aircraft.quaternion.set(state.orientation.x, state.orientation.y, state.orientation.z, state.orientation.w);
    aircraft.updateMatrixWorld(true);

    // Rigid mount: slightly forward of the body, pitched up by the configured uptilt.
    this.fpv.position.set(0, 0.02, -0.04);
    this.fpv.rotation.set((this.config.uptiltDeg * Math.PI) / 180, 0, 0);
    if (this.fpv.parent !== aircraft) aircraft.add(this.fpv);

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
    const horizontal = (this.config.fovHorizontalDeg * Math.PI) / 180;
    const vertical = 2 * Math.atan(Math.tan(horizontal / 2) / Math.max(aspect, 0.1));
    const fovDeg = (vertical * 180) / Math.PI;
    for (const camera of [this.fpv, this.chase]) {
      camera.aspect = aspect;
      camera.fov = fovDeg;
      camera.updateProjectionMatrix();
    }
  }
}
