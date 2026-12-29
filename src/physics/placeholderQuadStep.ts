import type { AircraftDefinition } from "../data/aircraftCatalog";
import {
  GRAVITY,
  add,
  clamp,
  cloneVec3,
  dot,
  integrateOrientation,
  length,
  normalize,
  quatFromYaw,
  quatRotate,
  scale,
  sub,
  type Vec3,
} from "./math";
import { betaflightRateRad } from "./rates";
import type { CollisionWorld, FlightInputs, RigidBodyState, SpawnPose } from "./types";

/**
 * Placeholder quad step in local NED / body FRD.
 *
 * Body frame: +X forward, +Y right, +Z down. Thrust acts along body -Z.
 * Canonical RC frame:
 * - roll +1 = stick right = roll right
 * - pitch +1 = stick forward = nose down
 * - yaw +1 = stick right = yaw right
 *
 * This is intentionally simple. A later FlightModel can replace it without
 * changing the sim loop.
 */

export interface PlaceholderParams {
  massKg: number;
  maxThrustN: number;
  dragLinear: number;
  dragQuadratic: number;
  inertia: Vec3;
  collisionRadius: number;
  rateTau: number;
  rates: AircraftDefinition["rates"];
}

export function paramsFromAircraft(aircraft: AircraftDefinition): PlaceholderParams {
  const arm = aircraft.armLengthM;
  const mass = aircraft.massKg;
  return {
    massKg: mass,
    maxThrustN: aircraft.maxThrustN,
    dragLinear: aircraft.dragLinear,
    dragQuadratic: aircraft.dragQuadratic,
    inertia: {
      x: mass * arm * arm * 0.35,
      y: mass * arm * arm * 0.35,
      z: mass * arm * arm * 0.55,
    },
    collisionRadius: Math.max(0.04, aircraft.frameSizeMm / 2000),
    rateTau: 0.035,
    rates: aircraft.rates,
  };
}

export function createSpawnState(spawn: SpawnPose, groundDown: number, radius: number): RigidBodyState {
  return {
    position: {
      x: spawn.position.x,
      y: spawn.position.y,
      z: Math.min(spawn.position.z, groundDown - radius),
    },
    velocity: { x: 0, y: 0, z: 0 },
    orientation: quatFromYaw(spawn.yawRad),
    angularVelocity: { x: 0, y: 0, z: 0 },
    armed: false,
    throttle: 0,
    time: 0,
    onGround: true,
  };
}

function targetBodyRates(inputs: FlightInputs, params: PlaceholderParams): Vec3 {
  if (!inputs.armed) {
    return { x: 0, y: 0, z: 0 };
  }
  // FRD: +roll about +X is roll right. Canonical pitch +1 is nose down, so the
  // FRD pitch rate (positive = nose up) is negated. +yaw about +Z is yaw right.
  const rollRate = betaflightRateRad(inputs.roll, params.rates.roll);
  const pitchRate = -betaflightRateRad(inputs.pitch, params.rates.pitch);
  const yawRate = betaflightRateRad(inputs.yaw, params.rates.yaw);
  return { x: rollRate, y: pitchRate, z: yawRate };
}

/**
 * Pure rigid-body step. `world` is queried from the incoming state only.
 * Returns a new state object; the input state is not mutated.
 */
export function stepPlaceholderQuad(
  state: RigidBodyState,
  inputs: FlightInputs,
  dt: number,
  params: PlaceholderParams,
  world: CollisionWorld,
): RigidBodyState {
  const armed = inputs.armed;
  const throttle = armed ? clamp(inputs.throttle, 0, 1) : 0;

  const target = targetBodyRates({ ...inputs, armed, throttle }, params);
  const omega = cloneVec3(state.angularVelocity);
  const torque: Vec3 = {
    x: (params.inertia.x * (target.x - omega.x)) / params.rateTau,
    y: (params.inertia.y * (target.y - omega.y)) / params.rateTau,
    z: (params.inertia.z * (target.z - omega.z)) / params.rateTau,
  };
  if (!armed) {
    torque.x = (-params.inertia.x * omega.x) / 0.12;
    torque.y = (-params.inertia.y * omega.y) / 0.12;
    torque.z = (-params.inertia.z * omega.z) / 0.12;
  }
  omega.x += (torque.x / params.inertia.x) * dt;
  omega.y += (torque.y / params.inertia.y) * dt;
  omega.z += (torque.z / params.inertia.z) * dt;

  const orientation = integrateOrientation(state.orientation, omega, dt);

  const thrustBody = { x: 0, y: 0, z: -throttle * params.maxThrustN };
  const thrustWorld = quatRotate(orientation, thrustBody);
  // Environment is sampled once at the start of the 1 ms step. Wind is airspeed, not a force.
  const env = inputs.environment.sample(state.time, state.position);
  const airVelocity = sub(state.velocity, env.windNed);
  const speed = length(airVelocity);
  const drag = add(
    scale(airVelocity, -params.dragLinear),
    scale(airVelocity, -params.dragQuadratic * speed),
  );
  const gravity = { x: 0, y: 0, z: GRAVITY * params.massKg };
  const force = add(add(thrustWorld, drag), gravity);
  const accel = scale(force, 1 / params.massKg);

  const velocity = {
    x: state.velocity.x + accel.x * dt,
    y: state.velocity.y + accel.y * dt,
    z: state.velocity.z + accel.z * dt,
  };
  let position = {
    x: state.position.x + velocity.x * dt,
    y: state.position.y + velocity.y * dt,
    z: state.position.z + velocity.z * dt,
  };

  const radius = params.collisionRadius;
  const ground = world.getGroundDown(position.x, position.y);
  let onGround = false;
  if (ground !== null && position.z > ground - radius) {
    position = { ...position, z: ground - radius };
    if (velocity.z > 0) velocity.z = 0;
    const friction = Math.exp(-8 * dt);
    velocity.x *= friction;
    velocity.y *= friction;
    omega.x *= friction;
    omega.y *= friction;
    omega.z *= friction;
    onGround = true;
  }

  const travel = sub(position, state.position);
  const travelLen = length(travel);
  if (travelLen > 1e-6) {
    const dir = scale(travel, 1 / travelLen);
    const hit = world.queryCollision(state.position, dir, travelLen + radius);
    if (hit && hit.distance <= travelLen + radius) {
      const n = normalize(hit.normal);
      position = add(hit.point, scale(n, radius + 0.001));
      const vn = dot(velocity, n);
      if (vn < 0) {
        velocity.x -= n.x * vn;
        velocity.y -= n.y * vn;
        velocity.z -= n.z * vn;
      }
      velocity.x *= 0.4;
      velocity.y *= 0.4;
      velocity.z *= 0.4;
    }
  }

  const groundAfter = world.getGroundDown(position.x, position.y);
  if (groundAfter !== null && position.z > groundAfter - radius) {
    position.z = groundAfter - radius;
    if (velocity.z > 0) velocity.z = 0;
    onGround = true;
  }

  return {
    position,
    velocity,
    orientation,
    angularVelocity: onGround && !armed ? { x: 0, y: 0, z: 0 } : omega,
    armed,
    throttle,
    time: state.time + dt,
    onGround,
  };
}
