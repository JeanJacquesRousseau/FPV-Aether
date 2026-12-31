import type { ProcessedInput } from "../input/types";
import type { FlightTelemetry } from "../physics/types";
import type { SimLoopStats } from "../sim/loop";
import { requireElement } from "./dom";

export class DebugOverlay {
  private readonly root = requireElement<HTMLPreElement>("debug-overlay");
  visible = false;

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.root.classList.toggle("hidden", !visible);
  }

  toggle(): void {
    this.setVisible(!this.visible);
  }

  update(input: ProcessedInput | null, stats: SimLoopStats, telemetry?: FlightTelemetry): void {
    if (!this.visible) return;
    if (!input) {
      this.root.textContent = "No input sample yet.";
      return;
    }
    const axes = input.raw.axes.map((value, index) => `  [${index}] ${value.toFixed(3)}`).join("\n");
    const buttons = input.raw.buttons
      .map((pressed, index) => (pressed ? String(index) : null))
      .filter((value) => value !== null)
      .join(", ");
    const motors = telemetry
      ? telemetry.motorOmega
          .map((omega, i) => {
            const thrust = telemetry.motorThrust[i] ?? 0;
            const output = telemetry.motorOutputs[i] ?? 0;
            return `  m${i + 1} ω ${omega.toFixed(0)} rad/s  T ${thrust.toFixed(2)} N  u ${output.toFixed(3)}`;
          })
          .join("\n")
      : "  (placeholder model)";
    this.root.textContent = [
      `controller: ${input.raw.connected ? input.raw.id : "(none)"}`,
      `mapping: ${input.raw.mapping || "-"}`,
      `source: ${input.source}`,
      "raw axes:",
      axes || "  (none)",
      `buttons down: ${buttons || "(none)"}`,
      "processed:",
      `  throttle ${input.throttle.toFixed(3)}`,
      `  yaw ${input.yaw.toFixed(3)}  pitch ${input.pitch.toFixed(3)}  roll ${input.roll.toFixed(3)}`,
      `  axis thr ${input.processedAxes.throttle.toFixed(3)} yaw ${input.processedAxes.yaw.toFixed(3)}`,
      `  axis pitch ${input.processedAxes.pitch.toFixed(3)} roll ${input.processedAxes.roll.toFixed(3)}`,
      `armed: ${input.armed ? "yes" : "no"}`,
      `physics: ${stats.stepsLastSecond} steps/s (target ${stats.physicsHz} Hz)`,
      `dropped: ${stats.droppedTimeS.toFixed(3)}s this frame, ${stats.droppedTimeTotalS.toFixed(3)}s total`,
      telemetry
        ? `battery: ${telemetry.batteryVoltage.toFixed(2)} V  sag ${telemetry.batterySag.toFixed(2)} V  I ${telemetry.batteryCurrent.toFixed(1)} A  SoC ${(telemetry.soc * 100).toFixed(1)}%`
        : "battery: n/a",
      `mode: ${telemetry?.mode ?? "n/a"}`,
      "motors:",
      motors,
    ].join("\n");
  }
}
