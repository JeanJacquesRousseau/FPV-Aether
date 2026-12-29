import type { Camera, Object3D, Scene, WebGLRenderer } from "three";
import type { RenderBasis } from "../physics/frames";
import type { CollisionHit, CollisionWorld, Vec3 } from "../physics/types";

export interface SpawnPoint {
  id: string;
  position: Vec3;
  /** Radians about NED +Down. 0 faces north, positive clockwise toward east. */
  yawRad: number;
}

export interface WorldLoadContext {
  scene: Scene;
  camera: Camera;
  renderer: WebGLRenderer;
}

export interface WorldLoadResult {
  ok: boolean;
  /** When a tiles world cannot load, the app falls back to the test field. */
  fallbackReason: string | null;
  attributions: string[];
}

export interface World extends CollisionWorld {
  readonly id: string;
  readonly kind: "procedural" | "tiles3d";
  /** Geographic east, up, and north expressed in this world's render frame. */
  readonly renderBasis: RenderBasis;
  load(context: WorldLoadContext): Promise<WorldLoadResult>;
  unload(): void;
  getSpawnPoints(): SpawnPoint[];
  getRoot(): Object3D;
  /** Per-frame streaming / animation. Safe to no-op. */
  update(camera: Camera, renderer: WebGLRenderer): void;
  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null;
}
