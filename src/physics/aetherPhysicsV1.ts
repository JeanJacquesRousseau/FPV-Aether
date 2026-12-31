import type { AircraftDefinition } from "../data/aircraftCatalog";
import { DETAILED_FLIGHT_MODEL_ID } from "../data/aircraftCatalog";
import { hitIsWater, V13ContactModel, waterSurfaceAltitudeM, type ContactModel } from "./contactModel";
import type { AircraftParams, FlightModeId } from "./ref/aircraft-params.schema";
import { NEUTRAL_ENVIRONMENT } from "../environment/neutral";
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
 * FlightModel adapter for the physics-team v1.3.2 reference.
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
  private contact: ContactModel = new V13ContactModel();
  private crashHint: string | null = null;
  /** Safety disarm stays latched until the arm input returns to disarmed and rises again. */
  private crashLatched = false;
  private rearmReleased = false;
  private armRefusedNotLevel = false;
  private armInputReleased = true;
  private frozen: { position: { x: number; y: number; z: number }; orientation: { w: number; x: number; y: number; z: number } } | null =
    null;
  private selectedMode: FlightModeId | null = null;

  constructor(contact: ContactModel = new V13ContactModel()) {
    this.contact = contact;
  }

  init(aircraft: AircraftDefinition, spawn: SpawnPose): void {
    this.aircraft = aircraft;
    const mode = this.selectedMode && aircraft.physics.control.modes.some((item) => item.mode === this.selectedMode)
      ? this.selectedMode
      : aircraft.physics.control.defaultMode;
    this.selectedMode = mode;
    this.sim = new Simulator(paramsWithCatalogSpin(aircraft), {
      dt: 0.001,
      mode,
    });
    this.sim.environment = NEUTRAL_ENVIRONMENT;
    this.crashHint = null;
    this.frozen = null;
    this.crashLatched = false;
    this.rearmReleased = false;
    this.armInputReleased = true;
    this.armRefusedNotLevel = false;
    this.lastArmed = false;
    this.applySpawn(spawn);
  }

  step(inputs: FlightInputs, dt: number, world: CollisionWorld): void {
    const sim = this.requireSim();
    if (Math.abs(dt - sim.dt) > 1e-12) {
      throw new Error(`aether-physics-v1 expects a ${sim.dt}s step, got ${dt}`);
    }
    if (!inputs.armed) this.armInputReleased = true;
    const tilt = this.bodyTiltDeg();
    const armEdge = inputs.armed && !this.lastArmed && this.armInputReleased;
    if (armEdge && tilt > 25) this.armRefusedNotLevel = true;
    else if (!inputs.armed || tilt <= 25) this.armRefusedNotLevel = false;
    if (armEdge) this.armInputReleased = false;
    const armed = this.armRefusedNotLevel ? false : inputs.armed;
    if (this.crashLatched) {
      if (!armed) this.rearmReleased = true;
      const rearmEdge = this.rearmReleased && armed && !this.lastArmed;
      if (!rearmEdge) {
        this.holdCrash(inputs.environment ?? NEUTRAL_ENVIRONMENT);
        world.queryCollision(sim.body.s.p, { x: 1, y: 0, z: 0 }, this.collisionRadius());
        return;
      }
      this.crashLatched = false;
      this.rearmReleased = false;
      this.crashHint = null;
      this.frozen = null;
    } else if (this.crashHint?.startsWith("CRASH")) {
      this.holdCrash(inputs.environment ?? NEUTRAL_ENVIRONMENT);
      world.queryCollision(sim.body.s.p, { x: 1, y: 0, z: 0 }, this.collisionRadius());
      return;
    }
    sim.world = this.contact.collisionQuery?.(world) ?? null;
    sim.environment = inputs.environment ?? NEUTRAL_ENVIRONMENT;
    if (armed !== this.lastArmed) {
      // Successful arming resets the vertical controller inside setArmed().
      // A full gps.reset() here would also clear crash-unrelated hold state, and a
      // reset outside the successful-arm branch would run while still disarmed.
      sim.setArmed(armed, inputs.throttle);
    } else if (!armed) {
      sim.armed = false;
    }
    sim.step(toPilotInput(inputs));
    if (!sim.resting) {
      this.contact.resolve(
        sim.body.s.p,
        { position: sim.body.s.p, velocity: sim.body.s.v },
        this.collisionRadius(),
        world,
        { lowThrust: !sim.armed || inputs.throttle <= 0.05 },
      );
    }
    this.lastArmed = sim.armed;
    this.lastThrottle = sim.armed ? inputs.throttle : 0;
    this.onGround = sim.onGround;
    this.settleRest(inputs);
    this.applyCrashClass(world);
  }

  /** Rest the craft on the ground under the spawn point. Used by the app before Fly. */
  placeOnGround(world: CollisionWorld, spawn: SpawnPose): void {
    const sim = this.requireSim();
    sim.world = this.contact.collisionQuery?.(world) ?? null;
    sim.placeOnGround(spawn.position.x, spawn.position.y, spawn.yawRad);
    sim.armed = false;
    sim.disarmReason = "none";
    sim.crash.reset();
    this.lastArmed = false;
    this.lastThrottle = 0;
    this.onGround = true;
    this.crashHint = null;
    this.frozen = null;
    this.crashLatched = false;
    this.rearmReleased = false;
    this.armInputReleased = true;
    this.armRefusedNotLevel = false;
  }

  getState(): RigidBodyState {
    const sim = this.requireSim();
    const s = sim.body.s;
    return {
      position: { x: s.p.x, y: s.p.y, z: s.p.z },
      velocity: { x: s.v.x, y: s.v.y, z: s.v.z },
      orientation: { w: s.q.w, x: s.q.x, y: s.q.y, z: s.q.z },
      angularVelocity: { x: s.w.x, y: s.w.y, z: s.w.z },
      armed: this.requireSim().armed,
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

  /** Write a clamped physics pose back into the simulator so the next step starts inside the bounds. */
  overrideState(state: RigidBodyState): void {
    const sim = this.requireSim();
    sim.body.s.p = { ...state.position };
    sim.body.s.v = { ...state.velocity };
    sim.body.s.q = { ...state.orientation };
    sim.body.s.w = { ...state.angularVelocity };
    sim.armed = state.armed;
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

  getCrashHint(): string | null {
    return this.crashHint;
  }

  refusedArmNotLevel(): boolean {
    return this.armRefusedNotLevel;
  }

  bodyTiltDeg(): number {
    const q = this.requireSim().body.s.q;
    const bz = {
      z: 1 - 2 * (q.x * q.x + q.y * q.y),
    };
    return (Math.acos(Math.max(-1, Math.min(1, bz.z))) * 180) / Math.PI;
  }

  getImpactState(): { lastImpactClass: string; disarmReason: string; onGround: boolean } {
    const sim = this.requireSim();
    return { lastImpactClass: sim.lastImpactClass, disarmReason: sim.disarmReason, onGround: sim.onGround };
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
    sim.contact.reset();
    sim.armed = false;
    this.lastArmed = false;
    this.lastThrottle = 0;
    this.onGround = true;
    this.crashHint = null;
    this.frozen = null;
    this.crashLatched = false;
    this.rearmReleased = false;
  }

  private settleRest(inputs: FlightInputs): void {
    const sim = this.requireSim();
    if (!sim.onGround) return;
    const speed = Math.hypot(sim.body.s.v.x, sim.body.s.v.y, sim.body.s.v.z);
    if (speed > 0.15) return;
    const thrust = sim.armed ? sim.motorThrustSum() : 0;
    // Disarmed or low-thrust rest only while weight still presses into the surface.
    if (sim.armed && inputs.throttle > 0.05 && thrust > sim.body.mass * 9.80665) return;
    if (thrust > sim.body.mass * 9.80665) return;
    sim.body.s.v = { x: sim.body.s.v.x, y: sim.body.s.v.y, z: 0 };
    if (!sim.armed) {
      sim.body.s.v = { x: 0, y: 0, z: 0 };
      sim.body.s.w = { x: 0, y: 0, z: 0 };
    }
    this.onGround = true;
  }

  private applyCrashClass(world: CollisionWorld): void {
    const sim = this.requireSim();
    const waterHit = sim.lastContact?.material === "water" || sim.disarmReason === "water";
    if (waterHit || (!sim.resting && hitIsWater(null, world, sim.body.s.p, this.collisionRadius()))) {
      this.beginWaterCrash(world);
      return;
    }
    // A bump hint must not hide a later crash or tip-over disarm. The latch holds
    // until the pilot releases arm and performs a new arm edge.
    if (sim.disarmReason === "tipover") this.latchCrash("CRASH: TIP-OVER");
    else if (sim.disarmReason === "crash" || sim.disarmReason === "runaway") this.latchCrash("CRASH");
    else if (this.crashHint) return;
    else if (sim.lastImpactClass === "landing") this.crashHint = "LANDING";
    else if (sim.lastImpactClass === "bump") this.crashHint = "BUMP";
  }

  private latchCrash(hint: string): void {
    this.crashLatched = true;
    this.rearmReleased = false;
    this.crashHint = hint;
    this.requireSim().armed = false;
    this.lastArmed = false;
    this.lastThrottle = 0;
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
    this.crashLatched = true;
    this.rearmReleased = false;
    this.crashHint = "CRASH: WATER";
    this.frozen = {
      position: { ...sim.body.s.p },
      orientation: { ...sim.body.s.q },
    };
    this.onGround = true;
  }

  private holdCrash(environment: FlightInputs["environment"]): void {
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
    // Sample at the step start, matching Simulator.plantStep, so the environment
    // clock stays with sim.time while the wreck is held. sim.time still advances
    // for the OSD timer and for deterministic replay.
    sim.environment = environment;
    environment.sample(sim.time, sim.body.s.p);
    sim.time += sim.dt;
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
  return waterSurfaceAltitudeM(world, north, east);
}

/** Attach catalog rendering spin signs so motorSpinDir can read rotationSign. */
export function paramsWithCatalogSpin(aircraft: AircraftDefinition): AircraftParams {
  const physics = aircraft.physics as AircraftParams & {
    catalog?: { rendering?: { motorPositionsM?: Array<{ motorIndex: number; rotationSign: number }> } };
  };
  return {
    ...physics,
    catalog: {
      rendering: {
        motorPositionsM: aircraft.visual.propellers.map((prop) => ({
          motorIndex: prop.motorIndex,
          rotationSign: prop.rotationSign,
        })),
      },
    },
  } as AircraftParams;
}

export function toPilotInput(inputs: FlightInputs): PilotInput {
  return {
    roll: inputs.roll,
    pitch: inputs.pitch,
    yaw: inputs.yaw,
    throttle: inputs.throttle,
  };
}
