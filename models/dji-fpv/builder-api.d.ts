import type * as THREE from "three";

export interface DjiFpvBuildOptions {
  includePointLights?: boolean;
  initialCameraTiltDeg?: number;
  initialLedEnabled?: boolean;
  initialAuxLightEnabled?: boolean;
  frontLedColor?: string | number;
}

export interface DjiFpvBounds {
  lengthM: number;
  widthM: number;
  heightM: number;
  min: [number, number, number];
  max: [number, number, number];
}

export interface DjiFpvModelHandle {
  root: THREE.Group;
  lod: THREE.LOD;
  lodGroups: [THREE.Group, THREE.Group, THREE.Group];
  propPivots: THREE.Object3D[];
  cameraMount: THREE.Object3D;
  setPropRpm(rpmFraction: number, dt: number): void;
  updateMotors(omegaRadS: readonly [number, number, number, number], dt: number): void;
  resetPropAngles(): void;
  setCameraTilt(deg: number): void;
  setForcedLod(level: 0 | 1 | 2 | null): void;
  getTriangleCounts(): { lod0: number; lod1: number; lod2: number };
  measureBounds(options?: { includeProps?: boolean; lodLevel?: 0 | 1 | 2 }): DjiFpvBounds;
  dispose(): void;
}

export const DJI_FPV_SPECS: {
  propDiameterM: number;
  motors: ReadonlyArray<{
    node: string;
    positionM: [number, number, number];
  }>;
};

export function buildDjiFpv(options?: DjiFpvBuildOptions): DjiFpvModelHandle;
