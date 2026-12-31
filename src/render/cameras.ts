import * as THREE from "three";
import type { AircraftCamera } from "../data/aircraftCatalog";
import { applyNedPose } from "../coords/nedRender";
import type { RenderBasis } from "../physics/frames";
import type { RigidBodyState } from "../physics/types";

export type CameraMode = "fpv" | "chase";

export type FovAxis = "horizontal" | "vertical" | "diagonal";

export interface CameraRigConfig {
  uptiltDeg: number;
  fovDeg: number;
  fovAxis: FovAxis;
  /** Aspect the catalog FOV was measured at, when the mount records one. */
  fovAspect: number | null;
  fovHorizontalDeg: number;
  positionM: [number, number, number];
  minTiltDeg: number;
  maxTiltDeg: number;
  stabilized: boolean;
  mountType: AircraftCamera["mountType"];
  nearM: number;
}

interface CameraMountFields {
  positionM?: [number, number, number];
  defaultUpTiltDeg?: number;
  uptiltDeg?: number;
  minTiltDeg?: number;
  maxTiltDeg?: number;
  stabilized?: boolean;
  mountType?: AircraftCamera["mountType"];
  type?: string;
  renderFovHorizontalDeg?: number;
  fovHorizontalDeg?: number;
  publishedFovDeg?: number;
  fovAxis?: string;
  fovAspect?: number;
  referenceAspect?: number;
}

/** Prefer catalog.rendering.cameraMount. The shipped aircraft record keeps that object. */
export function cameraMountOf(aircraft: {
  camera: AircraftCamera;
  rendering?: { cameraMount?: CameraMountFields };
}): CameraMountFields {
  return aircraft.rendering?.cameraMount ?? aircraft.camera;
}

function mountFovAxis(mount: CameraMountFields): FovAxis {
  if (mount.fovAxis === "vertical" || mount.fovAxis === "diagonal" || mount.fovAxis === "horizontal") {
    return mount.fovAxis;
  }
  // renderFovHorizontalDeg is the catalog's horizontal render FOV.
  return "horizontal";
}

function mountFovDeg(mount: CameraMountFields, axis: FovAxis): number {
  if (axis === "horizontal" && typeof mount.renderFovHorizontalDeg === "number") return mount.renderFovHorizontalDeg;
  if (typeof mount.publishedFovDeg === "number") return mount.publishedFovDeg;
  if (typeof mount.fovHorizontalDeg === "number") return mount.fovHorizontalDeg;
  if (typeof mount.renderFovHorizontalDeg === "number") return mount.renderFovHorizontalDeg;
  throw new Error("Camera mount is missing a field of view");
}

function mountAspect(mount: CameraMountFields): number | null {
  if (typeof mount.fovAspect === "number" && mount.fovAspect > 0) return mount.fovAspect;
  if (typeof mount.referenceAspect === "number" && mount.referenceAspect > 0) return mount.referenceAspect;
  return null;
}

export function clampCameraTilt(uptiltDeg: number, minTiltDeg: number, maxTiltDeg: number): number {
  return Math.min(maxTiltDeg, Math.max(minTiltDeg, uptiltDeg));
}

export function horizontalToVerticalFov(fovHorizontalDeg: number, aspect: number): number {
  const horizontal = (fovHorizontalDeg * Math.PI) / 180;
  const vertical = 2 * Math.atan(Math.tan(horizontal / 2) / Math.max(aspect, 0.1));
  return (vertical * 180) / Math.PI;
}

/** Convert a catalog FOV on the named axis into Three.js vertical FOV at the live aspect. */
export function catalogFovToVerticalDeg(
  fovDeg: number,
  axis: FovAxis,
  aspect: number,
  referenceAspect: number | null,
): number {
  const liveAspect = Math.max(aspect, 0.1);
  if (axis === "vertical") return fovDeg;
  if (axis === "diagonal") {
    const diag = (fovDeg * Math.PI) / 180;
    const ref = Math.max(referenceAspect ?? liveAspect, 0.1);
    const horizontal = 2 * Math.atan(Math.tan(diag / 2) * (ref / Math.hypot(ref, 1)));
    return horizontalToVerticalFov((horizontal * 180) / Math.PI, liveAspect);
  }
  const horizontalDeg =
    referenceAspect && Math.abs(referenceAspect - liveAspect) > 1e-6
      ? (2 * Math.atan(Math.tan((fovDeg * Math.PI) / 180 / 2) * (liveAspect / referenceAspect)) * 180) / Math.PI
      : fovDeg;
  return horizontalToVerticalFov(horizontalDeg, liveAspect);
}

export function cameraConfigFromAircraft(
  camera: AircraftCamera,
  overrideTiltDeg: number | null,
  overrideFovDeg: number | null,
  wheelbaseM: number,
  mount: CameraMountFields = camera,
): CameraRigConfig {
  const minTiltDeg = mount.minTiltDeg ?? camera.minTiltDeg;
  const maxTiltDeg = mount.maxTiltDeg ?? camera.maxTiltDeg;
  const defaultTilt = mount.defaultUpTiltDeg ?? mount.uptiltDeg ?? camera.uptiltDeg;
  const uptiltDeg = clampCameraTilt(overrideTiltDeg ?? defaultTilt, minTiltDeg, maxTiltDeg);
  const fovAxis = overrideFovDeg === null ? mountFovAxis(mount) : "horizontal";
  const fovDeg = overrideFovDeg ?? mountFovDeg(mount, fovAxis);
  const fovAspect = overrideFovDeg === null ? mountAspect(mount) : null;
  const position = mount.positionM ?? camera.positionM;
  return {
    uptiltDeg,
    fovDeg,
    fovAxis,
    fovAspect,
    fovHorizontalDeg: fovAxis === "horizontal" ? fovDeg : camera.fovHorizontalDeg,
    positionM: [position[0], position[1], position[2]],
    minTiltDeg,
    maxTiltDeg,
    stabilized: mount.stabilized ?? camera.stabilized,
    mountType: mount.mountType ?? camera.mountType,
    nearM: Math.min(0.02, Math.max(0.005, wheelbaseM * 0.04)),
  };
}

export function cameraConfigFromMount(
  aircraft: { camera: AircraftCamera; rendering?: { cameraMount?: CameraMountFields } },
  overrideTiltDeg: number | null,
  overrideFovDeg: number | null,
  wheelbaseM: number,
): CameraRigConfig {
  return cameraConfigFromAircraft(
    aircraft.camera,
    overrideTiltDeg,
    overrideFovDeg,
    wheelbaseM,
    cameraMountOf(aircraft),
  );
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
    this.fpv.fov = catalogFovToVerticalDeg(
      this.config.fovDeg,
      this.config.fovAxis,
      aspect,
      this.config.fovAspect,
    );
    this.fpv.updateProjectionMatrix();
    // Chase stays readable. Matching a 155° FPV lens makes a 5-inch quad a few pixels wide.
    this.chase.aspect = aspect;
    this.chase.fov = horizontalToVerticalFov(60, aspect);
    this.chase.updateProjectionMatrix();
  }
}
