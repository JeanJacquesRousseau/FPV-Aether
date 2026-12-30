/**
 * DJI FPV Failsafe RTH.
 * UM p.18: after RC loss longer than 3.5 s, retrace about 50 m, then Straight Line RTH.
 * Restoring the signal switches to Straight Line RTH and does not cancel it.
 * UM p.19 distance bands and p.36 signal-lost action.
 * Manual mode is excluded only from Low Battery RTH (p.18). Failsafe RTH has no
 * Manual exception. Manual has no auto-stabilisation (p.16), and the pause button
 * in Manual brakes, levels, and switches to Normal (p.42). Failsafe therefore
 * auto-levels, switches to Normal, and runs the configured signal-lost action.
 */
import type { CollisionWorld, FlightInputs, RigidBodyState, Vec3 } from "../physics/types";
import {
  FAILSAFE_LOSS_S,
  RTH_CLOSE_M,
  RTH_CRUISE_SPEED_MPS,
  RTH_MID_M,
  RTH_MID_SPEED_MPS,
  RTH_RETRACE_M,
} from "./failsafeConstants";

export type SignalLostAction = "rth" | "hover" | "land";
export type FailsafePhase =
  | "idle"
  | "pending"
  | "rth-retrace"
  | "rth-climb"
  | "rth-cruise"
  | "rth-land"
  | "hover"
  | "land";

export interface FailsafeStepInput {
  dt: number;
  armed: boolean;
  homeRecorded: boolean;
  gpsAvailable: boolean;
  linkLost: boolean;
  linkRestored: boolean;
  rthPressed: boolean;
  rthHeldS: number;
  flightMode: string;
  signalLostAction: SignalLostAction;
  rthAltitudeM: number;
  state: RigidBodyState;
  home: Vec3;
  route: Vec3[];
  world?: CollisionWorld | null;
}

export interface FailsafeStepResult {
  phase: FailsafePhase;
  rthActive: boolean;
  hoverActive: boolean;
  prompt: "lost-rth" | "rth-cancel" | "hover" | "land" | null;
  override: FlightInputs | null;
  switchToNormal: boolean;
  disarm: boolean;
  rthStarts: number;
}

const HOLD_RTH_S = 1;

export class FailsafeRthController {
  phase: FailsafePhase = "idle";
  rthStarts = 0;
  private lossS = 0;
  private retraceLeftM = RTH_RETRACE_M;
  private straight = false;
  private manualRth = false;
  private hoverS = 0;

  reset(): void {
    this.phase = "idle";
    this.lossS = 0;
    this.retraceLeftM = RTH_RETRACE_M;
    this.straight = false;
    this.manualRth = false;
    this.hoverS = 0;
  }

  isActive(): boolean {
    return this.phase !== "idle" && this.phase !== "pending";
  }

  step(input: FailsafeStepInput): FailsafeStepResult {
    const dt = Math.max(0, input.dt);
    if (!input.armed) {
      this.reset();
      return this.result(input, null, false);
    }

    if (input.linkLost) this.lossS += dt;
    else this.lossS = 0;

    const canCancel = input.linkRestored && input.rthPressed && !input.linkLost;
    if (this.isActive() && canCancel) {
      this.reset();
      return this.result(input, null, false);
    }

    if ((this.phase === "idle" || this.phase === "pending") && input.rthHeldS >= HOLD_RTH_S && !input.linkLost) {
      this.manualRth = true;
      this.beginRth(input);
    }

    if (this.phase === "idle" || this.phase === "pending") {
      if (input.linkLost && this.lossS > FAILSAFE_LOSS_S) this.beginAction(input);
      else if (input.linkLost) this.phase = "pending";
      else this.phase = "idle";
    }

    if (input.linkRestored && isRth(this.phase)) this.straight = true;

    if (this.phase === "hover") {
      this.hoverS += dt;
      if (!input.homeRecorded && this.hoverS > 8) this.phase = "land";
    }

    if (this.phase === "rth-retrace") {
      this.retraceLeftM -= Math.hypot(input.state.velocity.x, input.state.velocity.y) * dt;
      if (this.straight || this.retraceLeftM <= 0 || input.route.length < 2) {
        this.phase = bandPhase(input);
      }
    } else if (isRth(this.phase)) {
      this.phase = bandPhase(input);
    }

    if ((this.phase === "rth-land" || this.phase === "land") && input.state.onGround) {
      const disarm = true;
      this.reset();
      return { ...this.result(input, null, false), disarm };
    }

    const override = this.isActive() ? guide(this, input) : null;
    return this.result(input, override, this.isActive() && isManual(input.flightMode));
  }

  private beginAction(input: FailsafeStepInput): void {
    const action = input.signalLostAction;
    if (action === "hover" || !input.homeRecorded || !input.gpsAvailable) {
      this.phase = action === "land" ? "land" : "hover";
      this.hoverS = 0;
      return;
    }
    if (action === "land") {
      this.phase = "land";
      return;
    }
    this.beginRth(input);
  }

  private beginRth(input: FailsafeStepInput): void {
    this.rthStarts += 1;
    this.retraceLeftM = Math.min(RTH_RETRACE_M, routeLength(input.route));
    this.straight = input.linkRestored;
    this.phase = this.straight || this.retraceLeftM < 1 ? bandPhase(input) : "rth-retrace";
  }

  private result(input: FailsafeStepInput, override: FlightInputs | null, switchToNormal: boolean): FailsafeStepResult {
    return {
      phase: this.phase,
      rthActive: isRth(this.phase),
      hoverActive: this.phase === "hover" || this.phase === "land",
      prompt: promptFor(this.phase, input.linkLost, this.manualRth),
      override,
      switchToNormal,
      disarm: false,
      rthStarts: this.rthStarts,
    };
  }
}

export function bandPhase(input: Pick<FailsafeStepInput, "state" | "home" | "rthAltitudeM">): FailsafePhase {
  const dist = Math.hypot(input.state.position.x - input.home.x, input.state.position.y - input.home.y);
  const height = input.home.z - input.state.position.z;
  if (dist < RTH_CLOSE_M) return "rth-land";
  if (dist <= RTH_MID_M) return "rth-cruise";
  const target = Math.max(input.rthAltitudeM, height);
  if (height < target - 1) return "rth-climb";
  return "rth-cruise";
}

function guide(controller: FailsafeRthController, input: FailsafeStepInput): FlightInputs {
  const hover = 0.5;
  if (controller.phase === "hover") return stick(hover, 0, 0, 0);
  if (controller.phase === "land" || controller.phase === "rth-land") {
    return stick(0.36, 0, 0, yawToward(input.state, input.home));
  }
  const avoid = obstacleClimb(input);
  if (controller.phase === "rth-retrace") {
    const target = retraceTarget(input.route, RTH_RETRACE_M - controller["retraceLeftM"]);
    return stick(hover + avoid, 0, 0.35, yawToward(input.state, target));
  }
  const dist = Math.hypot(input.state.position.x - input.home.x, input.state.position.y - input.home.y);
  const height = input.home.z - input.state.position.z;
  const yaw = yawToward(input.state, input.home);
  if (controller.phase === "rth-climb") {
    return stick(0.74 + avoid, 0, 0.02, yaw);
  }
  const pitch = dist > RTH_MID_M ? speedPitch(RTH_CRUISE_SPEED_MPS) : speedPitch(RTH_MID_SPEED_MPS);
  const hold = dist > RTH_MID_M ? Math.max(input.rthAltitudeM, height) : height;
  const throttle = height < hold - 1.5 ? 0.64 : hover;
  return stick(throttle + avoid, 0, pitch, yaw);
}

function obstacleClimb(input: FailsafeStepInput): number {
  if (!input.world) return 0;
  const yaw = yawFromQuat(input.state.orientation);
  const forward = { x: Math.cos(yaw), y: Math.sin(yaw), z: 0 };
  const ahead = input.world.queryCollision(input.state.position, forward, 18);
  const below = input.world.queryCollision(input.state.position, { x: 0, y: 0, z: 1 }, 8);
  if (ahead || below) return 0.22;
  return 0;
}

function retraceTarget(route: Vec3[], alongM: number): Vec3 {
  if (route.length === 0) return { x: 0, y: 0, z: 0 };
  let left = Math.max(0, alongM);
  for (let i = route.length - 1; i > 0; i--) {
    const a = route[i]!;
    const b = route[i - 1]!;
    const seg = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    if (left <= seg) {
      const t = seg < 1e-6 ? 0 : left / seg;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
    }
    left -= seg;
  }
  return route[0]!;
}

function routeLength(route: Vec3[]): number {
  let sum = 0;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1]!;
    const b = route[i]!;
    sum += Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  }
  return sum;
}

function speedPitch(speedMps: number): number {
  return Math.min(0.7, speedMps / 20);
}

function yawToward(state: RigidBodyState, target: Vec3): number {
  const desired = Math.atan2(target.y - state.position.y, target.x - state.position.x);
  let err = desired - yawFromQuat(state.orientation);
  while (err > Math.PI) err -= Math.PI * 2;
  while (err < -Math.PI) err += Math.PI * 2;
  return Math.min(1, Math.max(-1, err / 0.7));
}

function yawFromQuat(q: { w: number; x: number; y: number; z: number }): number {
  return Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
}

function stick(throttle: number, roll: number, pitch: number, yaw: number): FlightInputs {
  return {
    throttle: Math.min(1, Math.max(0, throttle)),
    roll,
    pitch,
    yaw,
    armed: true,
    environment: null as unknown as FlightInputs["environment"],
  };
}

function promptFor(phase: FailsafePhase, linkLost: boolean, manualRth: boolean): FailsafeStepResult["prompt"] {
  if (phase === "pending" || ((isRth(phase) || phase === "hover" || phase === "land") && linkLost)) {
    if (phase === "hover") return "hover";
    if (phase === "land") return "land";
    return "lost-rth";
  }
  if ((isRth(phase) || phase === "hover") && (!linkLost || manualRth)) return "rth-cancel";
  return null;
}

function isRth(phase: FailsafePhase): boolean {
  return phase === "rth-retrace" || phase === "rth-climb" || phase === "rth-cruise" || phase === "rth-land";
}

function isManual(mode: string): boolean {
  return mode === "acro" || mode === "manual";
}
