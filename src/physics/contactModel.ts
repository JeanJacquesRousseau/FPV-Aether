import { RaycastCollisionAdapter, type RaycastWorld } from "./ref/collision-adapter";
import type { CollisionQuery } from "./ref/collision";
import { groundDownAt, type CollisionHit, type CollisionWorld, type Vec3 } from "./types";

export interface ContactBody {
  position: Vec3;
  velocity: Vec3;
}

export interface ContactResult {
  position: Vec3;
  velocity: Vec3;
  hit: CollisionHit | null;
  queried: boolean;
  resting: boolean;
}

export interface ContactOptions {
  /** True when the craft is disarmed or commanded thrust is low enough to settle. */
  lowThrust?: boolean;
}

/**
 * Replaceable contact step. The v1.3 solver runs inside the simulator; this
 * interface stays so the flight model can bind a world without changing callers.
 */
export interface ContactModel {
  resolve(
    previousPosition: Vec3,
    body: ContactBody,
    radius: number,
    world: CollisionWorld,
    options?: ContactOptions,
  ): ContactResult;
  /** Sphere-query world used by the v1.3 simulator. Null disables contact. */
  collisionQuery?(world: CollisionWorld): CollisionQuery;
}

export type WaterQueryWorld = CollisionWorld & {
  waterLevelAt?: (north: number, east: number) => number | null;
  sampleGround?: (north: number, east: number) => { water?: boolean; surface?: string | null };
  seaLevelM?: number;
};

/** Altitude in meters, up-positive. Null when this stack has no water surface. */
export function waterSurfaceAltitudeM(world: CollisionWorld, north: number, east: number): number | null {
  const query = world as WaterQueryWorld;
  if (typeof query.waterLevelAt === "function") {
    const level = query.waterLevelAt(north, east);
    if (level !== null && Number.isFinite(level)) return level;
  }
  if (typeof query.seaLevelM === "number" && Number.isFinite(query.seaLevelM)) {
    return query.seaLevelM;
  }
  return null;
}

export function hitIsWater(
  hit: CollisionHit | null,
  world: CollisionWorld,
  position: Vec3,
  radiusM = 0,
): boolean {
  // A water cell under the craft is not contact. Crash only when the sphere reaches the surface.
  if (hit?.surface === "water") {
    const sphereBottomAlt = -position.z - radiusM;
    return sphereBottomAlt <= -hit.point.z + 1e-3;
  }
  const waterAlt = waterSurfaceAltitudeM(world, position.x, position.y);
  if (waterAlt === null) return false;
  const sphereBottomAlt = -position.z - radiusM;
  return sphereBottomAlt <= waterAlt;
}

function asRaycastWorld(world: CollisionWorld): RaycastWorld {
  return {
    queryCollision: (origin, direction, maxDistance) => world.queryCollision(origin, direction, maxDistance),
    sweepCollision: world.sweepCollision
      ? (from, to, radius) => world.sweepCollision!(from, to, radius)
      : undefined,
    getGroundDown: (north, east) => groundDownAt(world, north, east) ?? Number.POSITIVE_INFINITY,
  };
}

/**
 * v1.3 contact binding. Builds sphere queries from queryCollision and uses
 * sweepCollision when the world provides it. The simulator solves contact.
 */
export class V13ContactModel implements ContactModel {
  queryCount = 0;
  private adapter: RaycastCollisionAdapter | null = null;
  private bound: CollisionWorld | null = null;

  collisionQuery(world: CollisionWorld): CollisionQuery {
    if (this.bound !== world || !this.adapter) {
      this.bound = world;
      this.adapter = new RaycastCollisionAdapter(asRaycastWorld(world));
    }
    return this.adapter;
  }

  resolve(
    _previousPosition: Vec3,
    body: ContactBody,
    _radius: number,
    world: CollisionWorld,
    _options?: ContactOptions,
  ): ContactResult {
    this.queryCount += 1;
    this.collisionQuery(world);
    const hit = world.queryCollision(body.position, { x: 0, y: 0, z: 1 }, 2);
    return {
      position: { ...body.position },
      velocity: { ...body.velocity },
      hit,
      queried: true,
      resting: false,
    };
  }
}
