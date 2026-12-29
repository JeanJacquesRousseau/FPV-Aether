import { nedToRender, renderToNed } from "./frames";
import type { CollisionHit, CollisionWorld, Vec3 } from "./types";

/**
 * Adapts a Y-up render/world query surface to the NED collision contract
 * consumed by the flight model. World implementations stay in the render frame;
 * this adapter is the conversion into physics.
 */
export class NedCollisionWorld implements CollisionWorld {
  constructor(private readonly inner: CollisionWorld) {}

  getGroundHeight(north: number, east: number): number {
    const render = nedToRender({ x: north, y: east, z: 0 });
    const up = this.inner.getGroundHeight(render.x, render.z);
    return -up;
  }

  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    const hit = this.inner.queryCollision(nedToRender(origin), nedToRender(direction), maxDistance);
    if (!hit) return null;
    return {
      point: renderToNed(hit.point),
      normal: renderToNed(hit.normal),
      distance: hit.distance,
    };
  }
}
