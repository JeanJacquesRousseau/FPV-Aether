import { add, dot, length, normalize, scale, sub } from "./math";
import type { CollisionHit, CollisionWorld, Vec3 } from "./types";

export const CONTACT_RESTITUTION = 0.2;
export const CONTACT_FRICTION = 0.5;
export const CONTACT_REST_SKIN_M = 0.002;
export const CONTACT_REST_SPEED_MPS = 0.05;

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
  /** True when net upward force can lift the craft off the contact. */
  releaseContact?: boolean;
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
    options?: ContactOptions,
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
    options: ContactOptions = {},
  ): ContactResult {
    const travel = sub(body.position, previousPosition);
    const travelLen = length(travel);
    const direction = travelLen > 1e-9 ? scale(travel, 1 / travelLen) : { x: 0, y: 0, z: 1 };
    const maxDistance = Math.max(travelLen, 1e-4) + radius + CONTACT_REST_SKIN_M;
    let hit = world.queryCollision(previousPosition, direction, maxDistance);
    this.queryCount += 1;
    // A nearly still craft can miss the support under it if the sweep follows a tiny lateral step.
    if ((!hit || hit.distance > travelLen + radius + CONTACT_REST_SKIN_M) && length(body.velocity) < CONTACT_REST_SPEED_MPS) {
      const downHit = world.queryCollision(body.position, { x: 0, y: 0, z: 1 }, radius + CONTACT_REST_SKIN_M);
      this.queryCount += 1;
      if (downHit) hit = downHit;
    }

    if (!hit || hit.distance > Math.max(travelLen, radius) + radius + CONTACT_REST_SKIN_M) {
      return { position: body.position, velocity: body.velocity, hit: null, queried: true, resting: false };
    }
    if (options.releaseContact) {
      // Lift is available: keep the physics pose unless it has gone through the surface.
      let normal = normalize(hit.normal);
      // A wall hit must stay on the incoming side. Ground contacts keep the authored normal so takeoff can leave.
      const horizontal = Math.hypot(direction.x, direction.y) > Math.abs(direction.z);
      if (horizontal && dot(normal, direction) > 0) normal = scale(normal, -1);
      const separation = dot(sub(body.position, hit.point), normal);
      if (separation >= radius) {
        return { position: body.position, velocity: body.velocity, hit, queried: true, resting: false };
      }
      const position = add(hit.point, scale(normal, radius));
      const vn = dot(body.velocity, normal);
      const velocity = vn < 0 ? sub(body.velocity, scale(normal, vn)) : { ...body.velocity };
      return { position, velocity, hit, queried: true, resting: false };
    }

    let normal = normalize(hit.normal);
    if (length(normal) < 1e-9) {
      normal = scale(direction, -1);
    }
    // Keep the outward normal pointing back toward the incoming craft.
    if (dot(normal, direction) > 0) {
      normal = scale(normal, -1);
    }

    const vn = dot(body.velocity, normal);
    const separation = dot(sub(body.position, hit.point), normal);
    const withinSkin = separation <= radius + CONTACT_REST_SKIN_M;
    const lowThrust = options.lowThrust === true;
    if (withinSkin && Math.abs(vn) < CONTACT_REST_SPEED_MPS && lowThrust) {
      const position = add(hit.point, scale(normal, radius));
      const tangential = sub(body.velocity, scale(normal, vn));
      return {
        position,
        velocity: scale(tangential, 1 - CONTACT_FRICTION),
        hit,
        queried: true,
        resting: true,
      };
    }

    const position = add(hit.point, scale(normal, radius));
    let velocity = { ...body.velocity };
    // Restitution only above the rest impact speed. Slower contacts settle.
    if (vn < 0 && Math.abs(vn) >= CONTACT_REST_SPEED_MPS) {
      velocity = sub(velocity, scale(normal, (1 + CONTACT_RESTITUTION) * vn));
    } else if (vn < 0) {
      velocity = sub(velocity, scale(normal, vn));
    }
    const vnAfter = dot(velocity, normal);
    const tangential = sub(velocity, scale(normal, vnAfter));
    velocity = add(scale(normal, vnAfter), scale(tangential, 1 - CONTACT_FRICTION));

    return { position, velocity, hit, queried: true, resting: false };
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

export function hitIsWater(
  hit: CollisionHit | null,
  world: CollisionWorld,
  position: Vec3,
  radiusM = 0,
): boolean {
  // A tagged water hit is contact only when the contact sphere has reached that surface.
  if (hit?.surface === "water") {
    const sphereBottomAlt = -position.z - radiusM;
    return sphereBottomAlt <= -hit.point.z + 1e-3;
  }
  const waterAlt = waterSurfaceAltitudeM(world, position.x, position.y);
  if (waterAlt === null) return false;
  const sphereBottomAlt = -position.z - radiusM;
  return sphereBottomAlt <= waterAlt;
}
