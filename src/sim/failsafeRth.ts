/**
 * DJI FPV Failsafe RTH.
 * UM p.18: after RC loss longer than 3.5 s, retrace about 50 m, then Straight Line RTH.
 * Restoring the signal switches to Straight Line RTH and does not cancel it.
 * UM p.19 distance bands and p.36 signal-lost action.
 * Manual RC-loss behaviour is an Aether design decision, not a manual quotation.
 * The failsafe section (pp. 18–19 and 36) describes Failsafe RTH, the 3.5 s loss,
 * and the hover / land / RTH actions. It does not say what Manual mode does when
 * the controller signal is lost. Aether switches Manual to Normal immediately on
 * pad loss so the aircraft can level and hold altitude, then starts that action
 * after 3.5 s.
 *
 * Return speed uses Sport limits. DJI FPV Normal caps horizontal speed at 8 m/s,
 * which cannot hold the 13.5 m/s RTH cruise. Sport allows 16 m/s and 45 deg tilt.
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
  | "rth-approach"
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
  rthDown: boolean;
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
  prompt: "lost" | "lost-rth" | "rth-cancel" | "hover" | "land" | null;
  override: FlightInputs | null;
  switchToNormal: boolean;
  useSport: boolean;
  disarm: boolean;
  rthStarts: number;
}

const HOLD_RTH_S = 1;
const RTH_APPROACH_M = 10;
const APPROACH_GAIN = 1.2;
const SPORT_SPEED_MPS = 16;
const RETRACE_STEP_M = 1;
const RETRACE_CAPTURE_M = 2;

export class FailsafeRthController {
  phase: FailsafePhase = "idle";
  rthStarts = 0;
  private lossS = 0;
  private straight = false;
  private manualRth = false;
  private hoverS = 0;
  private awaitRthRelease = false;
  private retracePath: Vec3[] = [];
  private retraceIndex = 0;

  reset(): void {
    this.phase = "idle";
    this.lossS = 0;
    this.straight = false;
    this.manualRth = false;
    this.hoverS = 0;
    this.retracePath = [];
    this.retraceIndex = 0;
  }

  isActive(): boolean {
    return this.phase !== "idle" && this.phase !== "pending";
  }

  retraceWaypoints(): Vec3[] {
    return this.retracePath.map((point) => ({ ...point }));
  }

  currentRetraceTarget(): Vec3 | null {
    if (this.phase !== "rth-retrace") return null;
    return this.retracePath[this.retraceIndex] ?? this.retracePath[this.retracePath.length - 1] ?? null;
  }

  step(input: FailsafeStepInput): FailsafeStepResult {
    const dt = Math.max(0, input.dt);
    if (!input.armed) {
      this.reset();
      return this.result(input, null, false);
    }

    if (!input.rthDown) this.awaitRthRelease = false;

    if (input.linkLost) this.lossS += dt;
    else this.lossS = 0;

    const canCancel = input.linkRestored && input.rthPressed && !input.linkLost;
    if (this.isActive() && canCancel) {
      this.reset();
      this.awaitRthRelease = true;
      return this.result(input, null, false);
    }

    if (
      (this.phase === "idle" || this.phase === "pending") &&
      !this.awaitRthRelease &&
      input.rthHeldS >= HOLD_RTH_S &&
      !input.linkLost
    ) {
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
      this.advanceRetrace(input);
      if (this.straight || this.retraceIndex >= this.retracePath.length) {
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
    this.straight = input.linkRestored;
    this.retracePath = sampleRetracePath(input.route, RTH_RETRACE_M, RETRACE_STEP_M);
    this.retraceIndex = 0;
    const dist = homeDistanceM(input);
    // UM p.19: closer than 5 m lands immediately. Check the band before retrace.
    if (dist < RTH_CLOSE_M) {
      this.phase = "rth-land";
      return;
    }
    this.phase = this.straight || this.retracePath.length < 2 ? bandPhase(input) : "rth-retrace";
  }

  private advanceRetrace(input: FailsafeStepInput): void {
    while (this.retraceIndex < this.retracePath.length) {
      const target = this.retracePath[this.retraceIndex]!;
      const dist = Math.hypot(input.state.position.x - target.x, input.state.position.y - target.y);
      if (dist > RETRACE_CAPTURE_M) break;
      this.retraceIndex += 1;
    }
  }

  private result(input: FailsafeStepInput, override: FlightInputs | null, switchToNormal: boolean): FailsafeStepResult {
    const useSport = isRth(this.phase) && this.phase !== "rth-land";
    return {
      phase: this.phase,
      rthActive: isRth(this.phase),
      hoverActive: this.phase === "hover" || this.phase === "land",
      prompt: promptFor(this.phase, input.linkLost, this.manualRth),
      override,
      switchToNormal,
      useSport,
      disarm: false,
      rthStarts: this.rthStarts,
    };
  }
}

export function homeDistanceM(input: Pick<FailsafeStepInput, "state" | "home">): number {
  return Math.hypot(input.state.position.x - input.home.x, input.state.position.y - input.home.y);
}

export function bandPhase(input: Pick<FailsafeStepInput, "state" | "home" | "rthAltitudeM">): FailsafePhase {
  const dist = homeDistanceM(input);
  const height = input.home.z - input.state.position.z;
  if (dist < RTH_CLOSE_M) return "rth-land";
  if (dist < RTH_APPROACH_M) return "rth-approach";
  if (dist <= RTH_MID_M) return "rth-cruise";
  const target = Math.max(input.rthAltitudeM, height);
  if (height < target - 1) return "rth-climb";
  return "rth-cruise";
}

/** Last `lengthM` of the flown path, reversed and sampled every `stepM`. */
export function sampleRetracePath(route: Vec3[], lengthM = RTH_RETRACE_M, stepM = RETRACE_STEP_M): Vec3[] {
  if (route.length === 0) return [];
  const reversed: Vec3[] = [{ ...route[route.length - 1]! }];
  let left = lengthM;
  for (let i = route.length - 1; i > 0 && left > 1e-6; i--) {
    const from = route[i]!;
    const to = route[i - 1]!;
    const seg = Math.hypot(from.x - to.x, from.y - to.y, from.z - to.z);
    if (seg < 1e-6) continue;
    if (seg <= left) {
      reversed.push({ ...to });
      left -= seg;
    } else {
      const t = left / seg;
      reversed.push({
        x: from.x + (to.x - from.x) * t,
        y: from.y + (to.y - from.y) * t,
        z: from.z + (to.z - from.z) * t,
      });
      left = 0;
    }
  }
  return resamplePath(reversed, stepM);
}

export function resamplePath(path: Vec3[], stepM: number): Vec3[] {
  if (path.length === 0) return [];
  const samples: Vec3[] = [{ ...path[0]! }];
  let carry = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const seg = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (seg < 1e-6) continue;
    let walked = stepM - carry;
    while (walked <= seg + 1e-9) {
      const t = walked / seg;
      samples.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
        z: a.z + (b.z - a.z) * t,
      });
      walked += stepM;
    }
    carry = seg - (walked - stepM);
    if (carry >= stepM) carry = 0;
  }
  const last = path[path.length - 1]!;
  const tail = samples[samples.length - 1]!;
  if (Math.hypot(last.x - tail.x, last.y - tail.y, last.z - tail.z) > 0.05) samples.push({ ...last });
  return samples;
}

function guide(controller: FailsafeRthController, input: FailsafeStepInput): FlightInputs {
  const hover = 0.5;
  if (controller.phase === "hover") return stick(hover, 0, 0, 0);
  const dist = homeDistanceM(input);
  const yawHome = yawToward(input.state, input.home);
  if (controller.phase === "land" || controller.phase === "rth-land") {
    const pitch = dist > 0.35 ? speedPitch(Math.min(1.6, 0.7 * dist)) : 0;
    // GPS modes hold altitude at throttle 0.5. Landing has to stay below that
    // even when the craft drifts just outside 1.5 m, or the descent stalls.
    return stick(0.34, 0, pitch, yawHome);
  }
  const avoid = obstacleClimb(input);
  if (controller.phase === "rth-retrace") {
    const target = controller.currentRetraceTarget() ?? input.home;
    return stick(hover + avoid, 0, speedPitch(RTH_MID_SPEED_MPS), yawToward(input.state, target));
  }
  const height = input.home.z - input.state.position.z;
  if (controller.phase === "rth-climb") {
    return stick(0.74 + avoid, 0, 0.02, yawHome);
  }
  if (controller.phase === "rth-approach") {
    const speed = Math.min(RTH_CRUISE_SPEED_MPS, APPROACH_GAIN * dist);
    const hold = height;
    const throttle = height < hold - 1.5 ? 0.64 : hover;
    return stick(throttle + avoid, 0, speedPitch(speed), yawHome);
  }
  const cruise = dist > RTH_MID_M ? RTH_CRUISE_SPEED_MPS : RTH_MID_SPEED_MPS;
  const pitch = speedPitch(cruise);
  const hold = dist > RTH_MID_M ? Math.max(input.rthAltitudeM, height) : height;
  const throttle = height < hold - 1.5 ? 0.64 : hover;
  return stick(throttle + avoid, 0, pitch, yawHome);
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

function speedPitch(speedMps: number): number {
  return Math.min(1, Math.max(0, speedMps / SPORT_SPEED_MPS));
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
  if (phase === "pending") return "lost";
  if ((isRth(phase) || phase === "hover" || phase === "land") && linkLost) {
    if (phase === "hover") return "hover";
    if (phase === "land") return "land";
    return "lost-rth";
  }
  if ((isRth(phase) || phase === "hover") && (!linkLost || manualRth)) return "rth-cancel";
  return null;
}

function isRth(phase: FailsafePhase): boolean {
  return (
    phase === "rth-retrace" ||
    phase === "rth-climb" ||
    phase === "rth-cruise" ||
    phase === "rth-approach" ||
    phase === "rth-land"
  );
}

function isManual(mode: string): boolean {
  return mode === "acro" || mode === "manual";
}
