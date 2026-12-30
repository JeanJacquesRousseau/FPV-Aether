/**
 * DJI FPV Failsafe RTH state machine.
 * UM p.18: Failsafe RTH after RC signal lost for more than 3.5 s if home is recorded.
 * Restore alone continues RTH; the pilot cancels with the RTH button.
 */
import type { FlightInputs, RigidBodyState, Vec3 } from "../physics/types";
import { FAILSAFE_LOSS_S, RTH_ALTITUDE_M } from "./failsafeConstants";

export { FAILSAFE_LOSS_S, RTH_ALTITUDE_M };

export type FailsafePhase = "idle" | "pending" | "rth-brake" | "rth-climb" | "rth-cruise" | "rth-land" | "hover" | "land";

export interface FailsafeStepInput {
  dt: number;
  armed: boolean;
  homeRecorded: boolean;
  linkLost: boolean;
  linkRestored: boolean;
  rthPressed: boolean;
  rthHeldS: number;
  flightMode: string;
  state: RigidBodyState;
  home: Vec3;
}

export interface FailsafeStepResult {
  phase: FailsafePhase;
  rthActive: boolean;
  hoverActive: boolean;
  prompt: "weak" | "lost-rth" | "rth-cancel" | "hover" | null;
  override: FlightInputs | null;
  switchToNormal: boolean;
  disarm: boolean;
}

const BRAKE_S = 0.6;
const HOLD_RTH_S = 1;

export class FailsafeRthController {
  phase: FailsafePhase = "idle";
  private lossS = 0;
  private brakeS = 0;
  private manualRth = false;

  reset(): void {
    this.phase = "idle";
    this.lossS = 0;
    this.brakeS = 0;
    this.manualRth = false;
  }

  isActive(): boolean {
    return this.phase !== "idle" && this.phase !== "pending";
  }

  step(input: FailsafeStepInput): FailsafeStepResult {
    const dt = Math.max(0, input.dt);
    if (!input.armed) {
      this.reset();
      return idleResult();
    }

    if (input.linkLost) this.lossS += dt;
    else this.lossS = 0;

    const wantManual = input.rthHeldS >= HOLD_RTH_S && !input.linkLost;
    if (wantManual && (this.phase === "idle" || this.phase === "pending")) {
      this.manualRth = true;
      this.beginRth();
    }

    if (this.phase === "idle" || this.phase === "pending") {
      if (input.linkLost && this.lossS >= FAILSAFE_LOSS_S) {
        if (input.homeRecorded) this.beginRth();
        else this.phase = "hover";
      } else if (input.linkLost) {
        this.phase = "pending";
      } else {
        this.phase = "idle";
      }
    } else if (this.phase === "hover" && !input.homeRecorded && input.linkLost) {
      // Stay hovering until the link returns or the pilot resets.
    }

    const rthActive = isRthPhase(this.phase);
    if (rthActive && input.linkRestored && input.rthPressed) {
      this.reset();
      return idleResult();
    }

    if (this.phase === "hover" && input.linkRestored && input.rthPressed) {
      this.reset();
      return idleResult();
    }

    if (this.phase === "rth-brake") {
      this.brakeS += dt;
      if (this.brakeS >= BRAKE_S) this.phase = nextRthPhase(input.state, input.home);
    } else if (isRthPhase(this.phase)) {
      this.phase = nextRthPhase(input.state, input.home);
    }

    if (this.phase === "rth-land" && input.state.onGround) {
      this.phase = "idle";
      this.manualRth = false;
      return { ...idleResult(), disarm: true };
    }

    const override = this.isActive() ? guide(this.phase, input.state, input.home) : null;
    return {
      phase: this.phase,
      rthActive: isRthPhase(this.phase),
      hoverActive: this.phase === "hover" || this.phase === "land",
      prompt: promptFor(this.phase, input.linkLost, input.linkRestored, this.manualRth),
      override,
      switchToNormal: this.isActive() && (input.flightMode === "acro" || input.flightMode === "manual"),
      disarm: false,
    };
  }

  private beginRth(): void {
    this.phase = "rth-brake";
    this.brakeS = 0;
  }
}

export function homeDistanceM(state: RigidBodyState, home: Vec3): number {
  return Math.hypot(state.position.x - home.x, state.position.y - home.y);
}

export function heightAboveHomeM(state: RigidBodyState, home: Vec3): number {
  return home.z - state.position.z;
}

function nextRthPhase(state: RigidBodyState, home: Vec3): FailsafePhase {
  const dist = homeDistanceM(state, home);
  const height = heightAboveHomeM(state, home);
  if (dist <= 5) return "rth-land";
  if (dist > 50 && height < RTH_ALTITUDE_M - 1) return "rth-climb";
  if (dist > 5) return "rth-cruise";
  return "rth-land";
}

function guide(phase: FailsafePhase, state: RigidBodyState, home: Vec3): FlightInputs {
  const hover = 0.5;
  if (phase === "rth-brake" || phase === "hover") {
    return stick(hover, 0, 0, 0, true);
  }
  if (phase === "land" || phase === "rth-land") {
    const dist = homeDistanceM(state, home);
    const yaw = yawToward(state, home);
    const pitch = dist > 1.2 ? 0.18 : 0;
    return stick(0.38, 0, pitch, yaw, true);
  }
  const height = heightAboveHomeM(state, home);
  const yaw = yawToward(state, home);
  if (phase === "rth-climb") {
    const climb = height < RTH_ALTITUDE_M ? 0.72 : hover;
    return stick(climb, 0, 0.05, yaw, true);
  }
  const dist = homeDistanceM(state, home);
  const pitch = dist > 50 ? 0.55 : 0.22;
  const throttle = height < RTH_ALTITUDE_M - 2 ? 0.62 : hover;
  return stick(throttle, 0, pitch, yaw, true);
}

function yawToward(state: RigidBodyState, home: Vec3): number {
  const north = home.x - state.position.x;
  const east = home.y - state.position.y;
  const desired = Math.atan2(east, north);
  const yaw = yawFromQuat(state.orientation);
  let err = desired - yaw;
  while (err > Math.PI) err -= Math.PI * 2;
  while (err < -Math.PI) err += Math.PI * 2;
  return clamp(err / 0.7, -1, 1);
}

function yawFromQuat(q: { w: number; x: number; y: number; z: number }): number {
  return Math.atan2(2 * (q.w * q.z + q.x * q.y), 1 - 2 * (q.y * q.y + q.z * q.z));
}

function stick(throttle: number, roll: number, pitch: number, yaw: number, armed: boolean): FlightInputs {
  return {
    throttle,
    roll,
    pitch,
    yaw,
    armed,
    environment: null as unknown as FlightInputs["environment"],
  };
}

function promptFor(
  phase: FailsafePhase,
  linkLost: boolean,
  linkRestored: boolean,
  manualRth: boolean,
): FailsafeStepResult["prompt"] {
  if (phase === "pending") return "lost-rth";
  if (isRthPhase(phase) || phase === "hover") {
    if (linkLost) return phase === "hover" ? "hover" : "lost-rth";
    if (linkRestored || manualRth || !linkLost) return "rth-cancel";
  }
  return null;
}

function isRthPhase(phase: FailsafePhase): boolean {
  return phase === "rth-brake" || phase === "rth-climb" || phase === "rth-cruise" || phase === "rth-land";
}

function idleResult(): FailsafeStepResult {
  return {
    phase: "idle",
    rthActive: false,
    hoverActive: false,
    prompt: null,
    override: null,
    switchToNormal: false,
    disarm: false,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
