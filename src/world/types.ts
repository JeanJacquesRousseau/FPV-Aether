import type { Camera, Object3D, Scene, WebGLRenderer } from "three";
import type { RenderBasis } from "../physics/frames";
import type { CollisionHit, CollisionWorld, Vec3 } from "../physics/types";
import type { Quat } from "../physics/math";
import type { StreamingSafety } from "./streamingSafety";

export type Attribution =
  | { type: "text"; text: string; url?: string }
  | { type: "image"; url: string; alt: string; url_link?: string };

export interface SpawnPoint {
  id: string;
  position: Vec3;
  /** Radians about NED +Down. 0 faces north, positive clockwise toward east. */
  yawRad: number;
  orientation: Quat;
}

export interface WorldLoadContext {
  scene: Scene;
  camera: Camera;
  renderer: WebGLRenderer;
}

export interface WorldLoadResult {
  ok: boolean;
  fallbackReason: string | null;
  attributions: string[];
  attributionItems?: Attribution[];
}

export interface World extends CollisionWorld, StreamingSafety {
  readonly id: string;
  readonly kind: "procedural" | "geodata" | "tiles3d";
  getGroundDown(north: number, east: number): number | null;
  /** Water depth in metres, positive down from sea level 0 m. Null when the raster is not loaded or the point is outside it. */
  getWaterDepth?(north: number, east: number): number | null;
  /** Surface material id name at a NED point, matching collision materials. */
  getSurfaceMaterial?(north: number, east: number): import("../physics/types").SurfaceMaterial | null;
  /** Geographic east, up, and north expressed in this world's render frame. */
  readonly renderBasis: RenderBasis;
  load(context: WorldLoadContext): Promise<WorldLoadResult>;
  unload(): void;
  getSpawnPoints(): SpawnPoint[];
  getRoot(): Object3D;
  update(camera: Camera, renderer: WebGLRenderer): void;
  setStreamingFocus(position: Vec3, velocity: Vec3): void;
  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null;
  sweepCollision?(
    from: Vec3,
    to: Vec3,
    radius: number,
  ): import("../physics/types").CollisionHit | import("../physics/types").NativeSweepHit | import("../physics/types").SweepCollisionHit | null;
}

export type { CollisionHit };
