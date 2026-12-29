import type { AircraftDefinition } from "../data/aircraftCatalog";
import { DETAILED_FLIGHT_MODEL_ID } from "../data/aircraftCatalog";
import type { AircraftParams } from "./ref/aircraft-params.schema";
import { CALM_ISA } from "./ref/environment";
import { Simulator, type PilotInput, type Telemetry } from "./ref/simulator";
import {
  nedBodyToRender,
  nedToRenderVec,
  renderToNedVec,
  spawnOrientationNed,
} from "./frames";
import {
  type CollisionWorld,
  type FlightInputs,
  type FlightModel,
  type FlightTelemetry,
  type RigidBodyState,
  type SpawnPose,
} from "./types";

/**
 * Catalog-branch input still uses pitch +1 = nose up (PR #1 is flipping this in
 * src/input/). The physics reference uses Betaflight pitch +1 = nose down.
 * Convert here so this PR does not edit the input layer.
 */
export const APP_PITCH_NOSE_UP_POSITIVE = true;

export class AetherPhysicsV1Model implements FlightModel {
  readonly id = DETAILED_FLIGHT_MODEL_ID;
  private aircraft: AircraftDefinition | null = null;
  private sim: Simulator | null = null;
  private lastArmed = false;
  private lastThrottle = 0;

  init(aircraft: AircraftDefinition, spawn: SpawnPose): void {
    this.aircraft = aircraft;
    this.sim = new Simulator(aircraft.physics as AircraftParams, {
      dt: 0.001,
      mode: aircraft.physics.control.defaultMode,
    });
    this.sim.environment = CALM_ISA;
    this.applySpawn(spawn);
  }

  step(inputs: FlightInputs, dt: number, world: CollisionWorld): void {
    const sim = this.requireSim();
    if (Math.abs(dt - sim.dt) > 1e-12) {
      throw new Error(`aether-physics-v1 expects a ${sim.dt}s step, got ${dt}`);
    }
    sim.environment = inputs.environment ?? CALM_ISA;
    sim.armed = inputs.armed;
    sim.step(toPilotInput(inputs));
    this.lastArmed = inputs.armed;
    this.lastThrottle = inputs.armed ? inputs.throttle : 0;
    this.applyGround(world);
  }

  getState(): RigidBodyState {
    const sim = this.requireSim();
    const p = nedToRenderVec(sim.body.s.p);
    const v = nedToRenderVec(sim.body.s.v);
    const omega = nedToRenderVec(sim.body.s.w);
    return {
      position: p,
      velocity: v,
      orientation: nedBodyToRender(sim.body.s.q),
      angularVelocity: omega,
      armed: this.lastArmed,
      throttle: this.lastThrottle,
      time: sim.time,
      onGround: this.onGround,
    };
  }

  getTelemetry(): FlightTelemetry {
    const sim = this.requireSim();
    const t: Telemetry = sim.telemetry();
    const ocv = sim.battery.ocv();
    return {
      batteryVoltage: t.batteryVoltage,
      batteryOcv: ocv,
      batterySag: ocv - t.batteryVoltage,
      batteryCurrent: t.batteryCurrent,
      soc: t.soc,
      motorOmega: t.motorOmega,
      motorThrust: t.motorThrust,
      motorOutputs: t.motorOutputs,
      mode: sim.mode,
      altitudeNed: t.altitude,
    };
  }

  reset(spawn: SpawnPose): void {
    if (!this.aircraft) {
      throw new Error("AetherPhysicsV1Model.reset called before init");
    }
    this.requireSim().reset();
    this.applySpawn(spawn);
  }

  /** Direct access for headless acceptance tests. Physics stays in NED. */
  getSimulator(): Simulator {
    return this.requireSim();
  }

  private onGround = false;

  private applySpawn(spawn: SpawnPose): void {
    const sim = this.requireSim();
    const radius = this.collisionRadius();
    const render = {
      x: spawn.position.x,
      y: spawn.position.y,
      z: spawn.position.z,
    };
    sim.body.s.p = renderToNedVec(render);
    sim.body.s.v = { x: 0, y: 0, z: 0 };
    sim.body.s.q = spawnOrientationNed(spawn.yawRad);
    sim.body.s.w = { x: 0, y: 0, z: 0 };
    sim.armed = false;
    this.lastArmed = false;
    this.lastThrottle = 0;
    this.onGround = true;
    void radius;
  }

  private applyGround(world: CollisionWorld): void {
    const sim = this.requireSim();
    const render = nedToRenderVec(sim.body.s.p);
    const radius = this.collisionRadius();
    const ground = world.getGroundHeight(render.x, render.z);
    if (render.y < ground + radius) {
      render.y = ground + radius;
      sim.body.s.p = renderToNedVec(render);
      const vel = nedToRenderVec(sim.body.s.v);
      if (vel.y < 0) vel.y = 0;
      sim.body.s.v = renderToNedVec(vel);
      this.onGround = true;
    } else {
      this.onGround = false;
    }
  }

  private collisionRadius(): number {
    const span = this.aircraft?.physics.geometry.wheelbaseM ?? 0.2;
    return Math.max(0.04, span / 2);
  }

  private requireSim(): Simulator {
    if (!this.sim) {
      throw new Error("AetherPhysicsV1Model used before init");
    }
    return this.sim;
  }
}

export function toPilotInput(inputs: FlightInputs): PilotInput {
  return {
    roll: inputs.roll,
    pitch: APP_PITCH_NOSE_UP_POSITIVE ? -inputs.pitch : inputs.pitch,
    yaw: inputs.yaw,
    throttle: inputs.throttle,
  };
}
