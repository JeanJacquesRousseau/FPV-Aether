import type { CollisionHit, CollisionWorld, Vec3 } from "./types";

/** Deterministic flat ground at y = 0, no obstacles. Used by unit tests. */
export class FlatWorld implements CollisionWorld {
  constructor(private readonly groundY = 0) {}

  getGroundHeight(_x: number, _z: number): number {
    return this.groundY;
  }

  queryCollision(_origin: Vec3, _direction: Vec3, _maxDistance: number): CollisionHit | null {
    return null;
  }
}
