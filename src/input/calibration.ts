import {
  axesAreNearRest,
  bindPrompt,
  cloneBindings,
  detectMovedAxis,
  STANDARD_BINDINGS,
  type GamepadBindings,
} from "./bindings";
import { hardwareInvertForPrompt } from "./rcFrame";
import { AXIS_NAMES, type AxisCalibration, type AxisName, type RawGamepadSnapshot } from "./types";

const BIND_ORDER: AxisName[] = ["yaw", "throttle", "roll", "pitch"];

export type CalibrationPhase = "idle" | "bind" | "center" | "range";

export class CalibrationSession {
  phase: CalibrationPhase = "idle";
  bindings: GamepadBindings = cloneBindings(STANDARD_BINDINGS);
  private bindIndex = 0;
  private bindRest: number[] = [];
  private waitingForRest = false;
  private center: Record<AxisName, number> = { throttle: 0, yaw: 0, pitch: 0, roll: 0 };
  private min: Record<AxisName, number> = { throttle: -1, yaw: -1, pitch: -1, roll: -1 };
  private max: Record<AxisName, number> = { throttle: 1, yaw: 1, pitch: 1, roll: 1 };

  start(): void {
    this.phase = "center";
  }

  startBind(pad: RawGamepadSnapshot, current: GamepadBindings): void {
    this.bindings = cloneBindings(current);
    this.bindIndex = 0;
    this.bindRest = [...pad.axes];
    this.waitingForRest = false;
    this.phase = "bind";
  }

  observeBind(pad: RawGamepadSnapshot): boolean {
    if (this.phase !== "bind" || !pad.connected) return false;
    if (this.waitingForRest) {
      if (axesAreNearRest(this.bindRest, pad.axes)) {
        this.waitingForRest = false;
        this.bindRest = [...pad.axes];
      }
      return false;
    }
    const name = BIND_ORDER[this.bindIndex];
    if (!name) {
      this.phase = "center";
      return true;
    }
    const used = BIND_ORDER.slice(0, this.bindIndex).map((axis) => this.bindings.axes[axis]);
    const detected = detectMovedAxis(this.bindRest, pad.axes, used);
    if (!detected) return false;
    this.bindings.axes[name] = detected.index;
    this.bindings.invert[name] = hardwareInvertForPrompt(detected.delta, name);
    this.bindIndex += 1;
    this.waitingForRest = true;
    if (this.bindIndex >= BIND_ORDER.length) {
      this.phase = "center";
      return true;
    }
    return false;
  }

  captureCenter(pad: RawGamepadSnapshot, bindings: GamepadBindings = this.bindings): void {
    if (!pad.connected) return;
    this.bindings = cloneBindings(bindings);
    for (const name of AXIS_NAMES) {
      const raw = pad.axes[bindings.axes[name]] ?? 0;
      this.center[name] = raw;
      this.min[name] = raw;
      this.max[name] = raw;
    }
    this.phase = "range";
  }

  observeRange(pad: RawGamepadSnapshot, bindings: GamepadBindings = this.bindings): void {
    if (this.phase !== "range" || !pad.connected) return;
    for (const name of AXIS_NAMES) {
      const raw = pad.axes[bindings.axes[name]] ?? 0;
      this.min[name] = Math.min(this.min[name], raw);
      this.max[name] = Math.max(this.max[name], raw);
    }
  }

  finish(): Record<AxisName, AxisCalibration> | null {
    if (this.phase === "idle") return null;
    const result = {} as Record<AxisName, AxisCalibration>;
    for (const name of AXIS_NAMES) {
      result[name] = {
        min: this.min[name],
        center: this.center[name],
        max: this.max[name],
      };
    }
    this.phase = "idle";
    return result;
  }

  statusText(): string {
    switch (this.phase) {
      case "idle":
        return "Idle";
      case "bind": {
        const name = BIND_ORDER[this.bindIndex];
        if (!name) return "Axis bind complete. Leave sticks centered, then Capture center.";
        if (this.waitingForRest) return "Return sticks to center.";
        return bindPrompt(name);
      }
      case "center":
        return "Leave sticks centered, then Capture center.";
      case "range":
        return "Move every stick to its extremes, then Save calibration.";
    }
  }
}
