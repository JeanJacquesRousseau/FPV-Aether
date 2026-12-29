import { GLTF_RENDER_BASIS, nedToRender, renderToNed, type RenderBasis } from "./frames";
import type { CollisionHit, CollisionWorld, Vec3 } from "./types";

/**
 * Adapts a Y-up render/world query surface to the NED collision contract
 * consumed by the flight model. World implementations stay in the render frame;
 * this adapter is the conversion into physics.
 */
export class NedCollisionWorld implements CollisionWorld {
  constructor(
    private readonly inner: CollisionWorld,
    private readonly basis: RenderBasis = GLTF_RENDER_BASIS,
  ) {}

  getGroundHeight(north: number, east: number): number {
    const render = nedToRender({ x: north, y: east, z: 0 }, this.basis);
    const up = this.inner.getGroundHeight(render.x, render.z);
    return -up;
  }

  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    const hit = this.inner.queryCollision(
      nedToRender(origin, this.basis),
      nedToRender(direction, this.basis),
      maxDistance,
    );
    if (!hit) return null;
    return {
      point: renderToNed(hit.point, this.basis),
      normal: renderToNed(hit.normal, this.basis),
      distance: hit.distance,
      surface: hit.surface,
    };
  }

  waterLevelAt(north: number, east: number): number | null {
    if (typeof this.inner.waterLevelAt !== "function") return null;
    const render = nedToRender({ x: north, y: east, z: 0 }, this.basis);
    return this.inner.waterLevelAt(render.x, render.z);
  }

  sampleGround(north: number, east: number): { water?: boolean; surface?: string | null } {
    if (typeof this.inner.sampleGround !== "function") return {};
    const render = nedToRender({ x: north, y: east, z: 0 }, this.basis);
    return this.inner.sampleGround(render.x, render.z);
  }
}
