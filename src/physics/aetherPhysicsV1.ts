import type { AircraftDefinition } from "../data/aircraftCatalog";
import { DETAILED_FLIGHT_MODEL_ID } from "../data/aircraftCatalog";
import type { AircraftParams } from "./ref/aircraft-params.schema";
import { CALM_ISA } from "./ref/environment";
import { qFromEuler, qnormalize } from "./ref/math";
import { Simulator, type PilotInput, type Telemetry } from "./ref/simulator";
import {
  type CollisionWorld,
  type FlightInputs,
  type FlightModel,
  type FlightTelemetry,
  type RigidBodyState,
  type SpawnPose,
} from "./types";

/**
 * FlightModel adapter for the physics-team v1.2 reference.
 * State is published in world NED / body FRD. The renderer converts to glTF.
 * Stick signs are the canonical RC frame: pitch +1 = stick forward = nose down.
 */
export class AetherPhysicsV1Model implements FlightModel {
  readonly id = DETAILED_FLIGHT_MODEL_ID;
  private aircraft: AircraftDefinition | null = null;
  private sim: Simulator | null = null;
  private lastArmed = false;
  private lastThrottle = 0;
  private onGround = false;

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
    const s = sim.body.s;
    return {
      position: { x: s.p.x, y: s.p.y, z: s.p.z },
      velocity: { x: s.v.x, y: s.v.y, z: s.v.z },
      orientation: { w: s.q.w, x: s.q.x, y: s.q.y, z: s.q.z },
      angularVelocity: { x: s.w.x, y: s.w.y, z: s.w.z },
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

  private applySpawn(spawn: SpawnPose): void {
    const sim = this.requireSim();
    sim.body.s.p = { x: spawn.position.x, y: spawn.position.y, z: spawn.position.z };
    sim.body.s.v = { x: 0, y: 0, z: 0 };
    sim.body.s.q = qnormalize(qFromEuler(0, 0, spawn.yawRad));
    sim.body.s.w = { x: 0, y: 0, z: 0 };
    sim.armed = false;
    this.lastArmed = false;
    this.lastThrottle = 0;
    this.onGround = true;
  }

  private applyGround(world: CollisionWorld): void {
    const sim = this.requireSim();
    const radius = this.collisionRadius();
    const groundDown = world.getGroundHeight(sim.body.s.p.x, sim.body.s.p.y);
    if (sim.body.s.p.z > groundDown - radius) {
      sim.body.s.p = { ...sim.body.s.p, z: groundDown - radius };
      if (sim.body.s.v.z > 0) {
        sim.body.s.v = { ...sim.body.s.v, z: 0 };
      }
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
    pitch: inputs.pitch,
    yaw: inputs.yaw,
    throttle: inputs.throttle,
  };
}
