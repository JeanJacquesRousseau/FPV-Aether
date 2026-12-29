import type { CollisionHit, CollisionWorld, Vec3 } from "./types";

/** Deterministic flat ground at NED down = 0, no obstacles. Used by unit tests. */
export class FlatWorld implements CollisionWorld {
  constructor(private readonly groundDown = 0) {}

  getGroundHeight(_north: number, _east: number): number {
    return this.groundDown;
  }

  queryCollision(_origin: Vec3, _direction: Vec3, _maxDistance: number): CollisionHit | null {
    return null;
  }
}
