import type { AircraftDefinition } from "../data/aircraftCatalog";
import { DETAILED_FLIGHT_MODEL_ID } from "../data/aircraftCatalog";
import { hitIsWater, InterimContactModel, type ContactModel } from "./contactModel";
import type { AircraftParams, FlightModeId } from "./ref/aircraft-params.schema";
import { NEUTRAL_ENVIRONMENT } from "../environment/neutral";
import { G, qFromEuler, qnormalize, qrotate } from "./ref/math";
import { Simulator, type PilotInput, type Telemetry } from "./ref/simulator";
import {
  type CollisionHit,
  type CollisionWorld,
  type FlightInputs,
  type FlightModel,
  type FlightTelemetry,
  type RigidBodyState,
  type SpawnPose,
} from "./types";
import { groundDownAt } from "./types";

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
  private contact: ContactModel = new InterimContactModel();
  private crashHint: string | null = null;
  private frozen: { position: { x: number; y: number; z: number }; orientation: { w: number; x: number; y: number; z: number } } | null =
    null;
  private selectedMode: FlightModeId | null = null;
  private lastHit: CollisionHit | null = null;
  private lastGroundDown: number | null = null;

  constructor(contact: ContactModel = new InterimContactModel()) {
    this.contact = contact;
  }

  init(aircraft: AircraftDefinition, spawn: SpawnPose): void {
    this.aircraft = aircraft;
    const mode = this.selectedMode && aircraft.physics.control.modes.some((item) => item.mode === this.selectedMode)
      ? this.selectedMode
      : aircraft.physics.control.defaultMode;
    this.selectedMode = mode;
    this.sim = new Simulator(aircraft.physics as AircraftParams, {
      dt: 0.001,
      mode,
    });
    this.sim.environment = NEUTRAL_ENVIRONMENT;
    this.applySpawn(spawn);
  }

  step(inputs: FlightInputs, dt: number, world: CollisionWorld): void {
    const sim = this.requireSim();
    if (Math.abs(dt - sim.dt) > 1e-12) {
      throw new Error(`aether-physics-v1 expects a ${sim.dt}s step, got ${dt}`);
    }
    if (this.crashHint) {
      this.holdCrash();
      world.queryCollision(sim.body.s.p, { x: 1, y: 0, z: 0 }, this.collisionRadius());
      return;
    }
    const previous = { x: sim.body.s.p.x, y: sim.body.s.p.y, z: sim.body.s.p.z };
    sim.environment = inputs.environment ?? NEUTRAL_ENVIRONMENT;
    sim.armed = inputs.armed;
    if (inputs.armed && (!this.lastArmed || inputs.throttle > 0.05)) this.onGround = false;
    sim.step(toPilotInput(inputs));
    this.lastArmed = inputs.armed;
    this.lastThrottle = inputs.armed ? inputs.throttle : 0;
    this.applyContact(world, previous, inputs);
    this.applyWaterCrash(world);
    if (!this.crashHint) this.applyGround(world, inputs);
  }

  /** Net upward force along world up. Positive means thrust can lift the craft. */
  private netUpwardForceN(): number {
    const sim = this.requireSim();
    const mass = this.aircraft?.physics.mass.auwKg ?? 1;
    const thrustUp = qrotate(sim.body.s.q, { x: 0, y: 0, z: -1 });
    const liftN = sim.motorThrustSum() * Math.max(0, -thrustUp.z);
    return liftN - mass * G;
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

  getCrashHint(): string | null {
    return this.crashHint;
  }

  /** Write a clamped physics pose back into the simulator so the next step starts inside the bounds. */
  overrideState(state: RigidBodyState): void {
    const sim = this.requireSim();
    sim.body.s.p = { ...state.position };
    sim.body.s.v = { ...state.velocity };
    sim.body.s.q = { ...state.orientation };
    sim.body.s.w = { ...state.angularVelocity };
    this.lastArmed = state.armed;
    this.lastThrottle = state.throttle;
    this.onGround = state.onGround;
    if (this.frozen) {
      this.frozen = {
        position: { ...state.position },
        orientation: { ...state.orientation },
      };
    }
  }

  getContactModel(): ContactModel {
    return this.contact;
  }

  supportedFlightModes(): string[] {
    return this.aircraft?.physics.control.modes.map((item) => item.mode) ?? [];
  }

  getFlightMode(): string {
    return this.sim?.mode ?? this.selectedMode ?? "acro";
  }

  setFlightMode(mode: string): boolean {
    const allowed = this.supportedFlightModes();
    if (!allowed.includes(mode)) return false;
    this.selectedMode = mode as FlightModeId;
    if (this.sim) this.sim.mode = this.selectedMode;
    return true;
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
    this.lastGroundDown = null;
    this.crashHint = null;
    this.frozen = null;
    this.lastHit = null;
  }

  private applyContact(
    world: CollisionWorld,
    previous: { x: number; y: number; z: number },
    inputs: FlightInputs,
  ): void {
    const sim = this.requireSim();
    const radius = this.collisionRadius();
    const resolved = this.contact.resolve(
      previous,
      { position: sim.body.s.p, velocity: sim.body.s.v },
      radius,
      world,
      {
        lowThrust: !inputs.armed || inputs.throttle <= 0.05,
        releaseContact: inputs.armed && this.netUpwardForceN() > 0,
      },
    );
    sim.body.s.p = { ...resolved.position };
    sim.body.s.v = { ...resolved.velocity };
    this.lastHit = resolved.hit;
    if (resolved.resting) this.onGround = true;
  }

  private applyWaterCrash(world: CollisionWorld): void {
    if (this.crashHint) return;
    const sim = this.requireSim();
    const radius = this.collisionRadius();
    if (hitIsWater(this.lastHit, world, sim.body.s.p, radius)) {
      this.beginWaterCrash(world);
    }
  }

  private beginWaterCrash(world: CollisionWorld): void {
    const sim = this.requireSim();
    const waterAlt = waterAltitudeForFreeze(world, sim.body.s.p.x, sim.body.s.p.y);
    const radius = this.collisionRadius();
    const freezeDown = waterAlt === null ? sim.body.s.p.z : -waterAlt;
    void radius;
    sim.body.s.p = { ...sim.body.s.p, z: Math.min(sim.body.s.p.z, freezeDown) };
    sim.body.s.v = { x: 0, y: 0, z: 0 };
    sim.body.s.w = { x: 0, y: 0, z: 0 };
    sim.armed = false;
    for (const motor of sim.motors) motor.reset();
    this.lastArmed = false;
    this.lastThrottle = 0;
    this.crashHint = "CRASH: WATER";
    this.frozen = {
      position: { ...sim.body.s.p },
      orientation: { ...sim.body.s.q },
    };
    this.onGround = true;
  }

  private holdCrash(): void {
    const sim = this.requireSim();
    if (this.frozen) {
      sim.body.s.p = { ...this.frozen.position };
      sim.body.s.q = { ...this.frozen.orientation };
    }
    sim.body.s.v = { x: 0, y: 0, z: 0 };
    sim.body.s.w = { x: 0, y: 0, z: 0 };
    sim.armed = false;
    for (const motor of sim.motors) motor.reset();
    this.lastArmed = false;
    this.lastThrottle = 0;
    sim.time += sim.dt;
  }

  private applyGround(world: CollisionWorld, inputs: FlightInputs): void {
    const sim = this.requireSim();
    const radius = this.collisionRadius();
    const groundDown = groundDownAt(world, sim.body.s.p.x, sim.body.s.p.y);
    if (groundDown === null) return;
    // A roof or wall that appears more than 0.5 m above the previous support is a wall, not a step.
    if (this.lastGroundDown !== null && groundDown < this.lastGroundDown - 0.5 && sim.body.s.p.z > groundDown) {
      sim.body.s.p = { ...sim.body.s.p, x: sim.body.s.p.x - sim.body.s.v.x * sim.dt, y: sim.body.s.p.y - sim.body.s.v.y * sim.dt };
      sim.body.s.v = { ...sim.body.s.v, x: 0, y: 0 };
      this.onGround = false;
      return;
    }
    this.lastGroundDown = groundDown;
    const restDown = groundDown - radius;
    const climbing = sim.body.s.v.z < -1e-4;
    if (inputs.armed && this.netUpwardForceN() > 0) {
      if (sim.body.s.p.z > restDown) {
        sim.body.s.p = { ...sim.body.s.p, z: restDown };
        if (sim.body.s.v.z > 0) sim.body.s.v = { ...sim.body.s.v, z: 0 };
      }
      this.onGround = sim.body.s.p.z >= restDown - 0.002 && !climbing;
      return;
    }
    // Only push the craft back out when it has gone through the surface.
    // A 2 mm settle band used to snap a climbing craft back every 1 ms step,
    // so hover-plus throttle could not leave the ground.
    if (sim.body.s.p.z > restDown) {
      sim.body.s.p = { ...sim.body.s.p, z: restDown };
      if (sim.body.s.v.z > 0) sim.body.s.v = { ...sim.body.s.v, z: 0 };
      this.onGround = !climbing;
      return;
    }
    if (!climbing && sim.body.s.p.z >= restDown - 0.002 && Math.abs(sim.body.s.v.z) < 0.05) {
      sim.body.s.p = { ...sim.body.s.p, z: restDown };
      sim.body.s.v = { ...sim.body.s.v, z: 0 };
      this.onGround = true;
      return;
    }
    this.onGround = false;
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

function waterAltitudeForFreeze(world: CollisionWorld, north: number, east: number): number | null {
  if (typeof world.waterLevelAt === "function") {
    const level = world.waterLevelAt(north, east);
    if (level !== null && Number.isFinite(level)) return level;
  }
  return null;
}

export function toPilotInput(inputs: FlightInputs): PilotInput {
  return {
    roll: inputs.roll,
    pitch: inputs.pitch,
    yaw: inputs.yaw,
    throttle: inputs.throttle,
  };
}
