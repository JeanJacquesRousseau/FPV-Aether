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
import { axisRateRad } from "./rates";
import type { CollisionWorld, FlightInputs, RigidBodyState, SpawnPose } from "./types";

/**
 * Placeholder quad step.
 *
 * Body frame: +Y thrust/up, -Z nose/forward, +X right.
 * Stick signs expected by this step:
 * - roll +1 = roll right
 * - pitch +1 = nose up (stick back)
 * - yaw +1 = yaw right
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
  const physics = aircraft.physics;
  const mass = physics?.mass.auwKg ?? aircraft.massKg;
  const arm = physics ? physics.geometry.wheelbaseM / 2 : aircraft.armLengthM;
  const maxThrustN = physics
    ? 4 * physics.propulsion.kT * physics.propulsion.maxOmegaRadS ** 2
    : aircraft.maxThrustN;
  // Placeholder drag stays isotropic. Use the body-X coefficients until the detailed model lands.
  const dragLinear = physics?.aero.linRotorDrag.x ?? aircraft.dragLinear;
  const dragQuadratic = physics?.aero.quadDrag.x ?? aircraft.dragQuadratic;
  const inertia = physics
    ? {
        // Render/placeholder body is +Y up. FRD ixx→X, izz→Y, iyy→Z.
        x: physics.inertia.ixx,
        y: physics.inertia.izz,
        z: physics.inertia.iyy,
      }
    : {
        x: mass * arm * arm * 0.35,
        y: mass * arm * arm * 0.55,
        z: mass * arm * arm * 0.35,
      };
  const spanM = physics?.geometry.wheelbaseM ?? aircraft.frameSizeMm / 1000;
  return {
    massKg: mass,
    maxThrustN,
    dragLinear,
    dragQuadratic,
    inertia,
    collisionRadius: Math.max(0.04, spanM / 2),
    rateTau: 0.035,
    rates: aircraft.rates,
  };
}

export function createSpawnState(spawn: SpawnPose, groundHeight: number, radius: number): RigidBodyState {
  return {
    position: {
      x: spawn.position.x,
      y: Math.max(spawn.position.y, groundHeight + radius),
      z: spawn.position.z,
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
  // Positive pitch stick (nose up) is negative rotation about +X.
  const pitchRate = -axisRateRad(inputs.pitch, params.rates, 1);
  // Positive yaw stick (yaw right) is negative rotation about +Y in this frame.
  const yawRate = -axisRateRad(inputs.yaw, params.rates, 2);
  // Positive roll stick (roll right) is negative rotation about +Z.
  const rollRate = -axisRateRad(inputs.roll, params.rates, 0);
  return { x: pitchRate, y: yawRate, z: rollRate };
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
  // First-order rate tracking written as torque / inertia so a later model can swap the torque source.
  const torque: Vec3 = {
    x: (params.inertia.x * (target.x - omega.x)) / params.rateTau,
    y: (params.inertia.y * (target.y - omega.y)) / params.rateTau,
    z: (params.inertia.z * (target.z - omega.z)) / params.rateTau,
  };
  if (!armed) {
    // Disarmed: bleed rates instead of tracking sticks.
    torque.x = (-params.inertia.x * omega.x) / 0.12;
    torque.y = (-params.inertia.y * omega.y) / 0.12;
    torque.z = (-params.inertia.z * omega.z) / 0.12;
  }
  omega.x += (torque.x / params.inertia.x) * dt;
  omega.y += (torque.y / params.inertia.y) * dt;
  omega.z += (torque.z / params.inertia.z) * dt;

  const orientation = integrateOrientation(state.orientation, omega, dt);

  const thrustBody = { x: 0, y: throttle * params.maxThrustN, z: 0 };
  const thrustWorld = quatRotate(orientation, thrustBody);
  const env = inputs.environment.sample(state.time, {
    x: -state.position.z,
    y: state.position.x,
    z: -state.position.y,
  });
  const wind = { x: env.windNed.y, y: -env.windNed.z, z: -env.windNed.x };
  const airVelocity = sub(state.velocity, wind);
  const speed = length(airVelocity);
  const drag = add(
    scale(airVelocity, -params.dragLinear),
    scale(airVelocity, -params.dragQuadratic * speed),
  );
  const gravity = { x: 0, y: -GRAVITY * params.massKg, z: 0 };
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
  const ground = world.getGroundHeight(position.x, position.z);
  let onGround = false;
  if (position.y < ground + radius) {
    position = { ...position, y: ground + radius };
    if (velocity.y < 0) velocity.y = 0;
    const friction = Math.exp(-8 * dt);
    velocity.x *= friction;
    velocity.z *= friction;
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

  // Keep a resting craft from sinking if the ground query changes under it.
  const groundAfter = world.getGroundHeight(position.x, position.z);
  if (position.y < groundAfter + radius) {
    position.y = groundAfter + radius;
    if (velocity.y < 0) velocity.y = 0;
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
