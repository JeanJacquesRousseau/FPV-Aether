import { add, dot, length, normalize, scale, sub } from "./math";
import type { CollisionHit, CollisionWorld, Vec3 } from "./types";

export const CONTACT_RESTITUTION = 0.2;
export const CONTACT_FRICTION = 0.5;

export interface ContactBody {
  position: Vec3;
  velocity: Vec3;
}

export interface ContactResult {
  position: Vec3;
  velocity: Vec3;
  hit: CollisionHit | null;
  queried: boolean;
}

/**
 * Replaceable contact step. Spec v1.3 can swap this implementation without
 * changing the flight-model adapter.
 */
export interface ContactModel {
  resolve(
    previousPosition: Vec3,
    body: ContactBody,
    radius: number,
    world: CollisionWorld,
  ): ContactResult;
}

/**
 * Interim CG sweep used until the physics team's v1.3 contact model arrives.
 * Sweeps previous→new position so a 5 m/s step cannot tunnel, places the craft
 * one collision radius off the hit along the outward normal, applies restitution
 * and tangential friction, and leaves attitude unchanged.
 */
export class InterimContactModel implements ContactModel {
  queryCount = 0;

  resolve(
    previousPosition: Vec3,
    body: ContactBody,
    radius: number,
    world: CollisionWorld,
  ): ContactResult {
    const travel = sub(body.position, previousPosition);
    const travelLen = length(travel);
    const direction = travelLen > 1e-9 ? scale(travel, 1 / travelLen) : { x: 1, y: 0, z: 0 };
    const maxDistance = Math.max(travelLen, 1e-4) + radius;
    const hit = world.queryCollision(previousPosition, direction, maxDistance);
    this.queryCount += 1;

    if (!hit || hit.distance > travelLen + radius) {
      return { position: body.position, velocity: body.velocity, hit: null, queried: true };
    }

    let normal = normalize(hit.normal);
    if (length(normal) < 1e-9) {
      normal = scale(direction, -1);
    }
    // Keep the outward normal pointing back toward the incoming craft.
    if (dot(normal, direction) > 0) {
      normal = scale(normal, -1);
    }

    const position = add(hit.point, scale(normal, radius));
    let velocity = { ...body.velocity };
    const vn = dot(velocity, normal);
    if (vn < 0) {
      velocity = sub(velocity, scale(normal, (1 + CONTACT_RESTITUTION) * vn));
    }
    const vnAfter = dot(velocity, normal);
    const tangential = sub(velocity, scale(normal, vnAfter));
    velocity = add(scale(normal, vnAfter), scale(tangential, 1 - CONTACT_FRICTION));

    return { position, velocity, hit, queried: true };
  }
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

export function hitIsWater(hit: CollisionHit | null, world: CollisionWorld, position: Vec3): boolean {
  if (hit?.surface === "water") return true;
  const query = world as WaterQueryWorld;
  if (typeof query.sampleGround === "function") {
    const sample = query.sampleGround(position.x, position.y);
    if (sample?.water || sample?.surface === "water") return true;
  }
  const waterAlt = waterSurfaceAltitudeM(world, position.x, position.y);
  if (waterAlt === null) return false;
  const altitude = -position.z;
  return altitude <= waterAlt;
}
