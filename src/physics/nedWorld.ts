import type { CollisionHit, CollisionWorld, GroundSample, Vec3 } from "./types";

/**
 * Worlds already answer collision queries in local NED. This adapter keeps the
 * catalog flight-model boundary while forwarding the open-data ground sample.
 */
export class NedCollisionWorld implements CollisionWorld {
  constructor(private readonly inner: CollisionWorld) {}

  getGroundDown(north: number, east: number): number | null {
    return this.inner.getGroundDown(north, east);
  }

  sampleGround(north: number, east: number): GroundSample {
    if (this.inner.sampleGround) return this.inner.sampleGround(north, east);
    const down = this.inner.getGroundDown(north, east);
    if (down === null) return { loaded: false, down: null, surface: null, water: false };
    return { loaded: true, down, surface: "terrain", water: false };
  }

  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    return this.inner.queryCollision(origin, direction, maxDistance);
  }
}
