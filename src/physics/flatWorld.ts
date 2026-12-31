import type { CollisionHit, CollisionWorld, GroundSample, Vec3 } from "./types";

/** Deterministic flat ground at NED Down = 0, no obstacles. Used by unit tests. */
export class FlatWorld implements CollisionWorld {
  constructor(private readonly groundDown = 0) {}

  getGroundDown(_north: number, _east: number): number | null {
    return this.groundDown;
  }

  getGroundHeight(_north: number, _east: number): number {
    return this.groundDown;
  }

  sampleGround(_north: number, _east: number): GroundSample {
    return { loaded: true, down: this.groundDown, surface: "terrain", water: false };
  }

  queryCollision(_origin: Vec3, _direction: Vec3, _maxDistance: number): CollisionHit | null {
    return null;
  }
}
