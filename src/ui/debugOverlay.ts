import type { ProcessedInput } from "../input/types";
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

  update(input: ProcessedInput | null, stats: SimLoopStats): void {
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
    ].join("\n");
  }
}
