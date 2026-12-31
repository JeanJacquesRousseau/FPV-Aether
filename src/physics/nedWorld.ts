import type { CollisionHit, CollisionWorld, GroundSample, NativeSweepHit, Vec3 } from "./types";
import { groundDownAt } from "./types";

/**
 * Worlds already answer collision queries in local NED. This adapter keeps the
 * catalog flight-model boundary while forwarding the open-data ground sample.
 */
export class NedCollisionWorld implements CollisionWorld {
  sweepCollision?: (from: Vec3, to: Vec3, radius: number) => CollisionHit | NativeSweepHit | null;

  constructor(private readonly inner: CollisionWorld) {
    if (typeof inner.sweepCollision === "function") {
      this.sweepCollision = (from, to, radius) => inner.sweepCollision!(from, to, radius);
    }
  }

  getGroundDown(north: number, east: number): number | null {
    return groundDownAt(this.inner, north, east);
  }

  getGroundHeight(north: number, east: number): number {
    return this.getGroundDown(north, east) ?? 0;
  }

  sampleGround(north: number, east: number): GroundSample {
    const sample = this.inner.sampleGround?.(north, east);
    if (sample && "loaded" in sample) return sample;
    const down = this.getGroundDown(north, east);
    if (down === null) return { loaded: false, down: null, surface: null, water: false };
    return {
      loaded: true,
      down,
      surface: sample?.surface === "water" || sample?.water ? "water" : "terrain",
      water: Boolean(sample?.water || sample?.surface === "water"),
    };
  }

  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): CollisionHit | null {
    return this.inner.queryCollision(origin, direction, maxDistance);
  }

  waterLevelAt(north: number, east: number): number | null {
    return this.inner.waterLevelAt?.(north, east) ?? null;
  }
}
