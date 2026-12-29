import { AXIS_NAMES, type AxisCalibration, type AxisName, type RawGamepadSnapshot } from "./types";
import { DS4_MODE2_AXES } from "./mapping";

export type CalibrationPhase = "idle" | "center" | "range";

export class CalibrationSession {
  phase: CalibrationPhase = "idle";
  private center: Record<AxisName, number> = { throttle: 0, yaw: 0, pitch: 0, roll: 0 };
  private min: Record<AxisName, number> = { throttle: -1, yaw: -1, pitch: -1, roll: -1 };
  private max: Record<AxisName, number> = { throttle: 1, yaw: 1, pitch: 1, roll: 1 };

  start(): void {
    this.phase = "center";
  }

  captureCenter(pad: RawGamepadSnapshot): void {
    if (!pad.connected) return;
    for (const name of AXIS_NAMES) {
      const raw = pad.axes[DS4_MODE2_AXES[name]] ?? 0;
      this.center[name] = raw;
      this.min[name] = raw;
      this.max[name] = raw;
    }
    this.phase = "range";
  }

  observeRange(pad: RawGamepadSnapshot): void {
    if (this.phase !== "range" || !pad.connected) return;
    for (const name of AXIS_NAMES) {
      const raw = pad.axes[DS4_MODE2_AXES[name]] ?? 0;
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
      case "center":
        return "Leave sticks centered, then Capture center.";
      case "range":
        return "Move every stick to its extremes, then Save calibration.";
    }
  }
}
