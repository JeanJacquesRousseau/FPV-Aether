import type { FlightTelemetry, RigidBodyState } from "../physics/types";
import { length } from "../physics/math";
import { requireElement } from "./dom";

export class Osd {
  private readonly armed = requireElement("osd-armed");
  private readonly timer = requireElement("osd-timer");
  private readonly voltage = requireElement("osd-voltage");
  private readonly throttle = requireElement("osd-throttle");
  private readonly alt = requireElement("osd-alt");
  private readonly speed = requireElement("osd-speed");
  private readonly mode = requireElement("osd-mode");
  private flightTime = 0;

  resetTimer(): void {
    this.flightTime = 0;
  }

  update(
    state: RigidBodyState,
    groundHeight: number,
    cellCount: number,
    dt: number,
    hint: string | null = null,
    telemetry?: FlightTelemetry,
    modeLabel?: string,
  ): void {
    if (state.armed) this.flightTime += dt;
    if (hint === "RX LOSS / FAILSAFE") {
      this.armed.textContent = hint;
      this.armed.className = "failsafe";
    } else if (hint?.startsWith("CRASH")) {
      this.armed.textContent = "CRASH";
      this.armed.className = "failsafe";
    } else if (hint && !state.armed) {
      this.armed.textContent = hint;
      this.armed.className = "failsafe";
    } else {
      this.armed.textContent = state.armed ? "ARMED" : "DISARMED";
      this.armed.className = state.armed ? "armed" : "disarmed";
    }
    this.timer.textContent = formatTimer(this.flightTime);
    this.mode.textContent = osdModeLabel(modeLabel ?? telemetry?.mode ?? "acro");
    const volts = telemetry ? telemetry.batteryVoltage : cellCount * 4.2;
    this.voltage.textContent = `${volts.toFixed(1)}V`;
    this.throttle.textContent = `THR ${Math.round(state.throttle * 100)}%`;
    const agl = groundHeight - state.position.z;
    this.alt.textContent = `ALT ${agl.toFixed(1)}m`;
    this.speed.textContent = `SPD ${length(state.velocity).toFixed(1)}m/s`;
  }
}

export function osdModeLabel(mode: string): string {
  if (mode === "acro" || mode === "manual") return "MANUAL";
  if (mode === "normal") return "NORMAL";
  if (mode === "sport") return "SPORT";
  return mode.toUpperCase();
}

function formatTimer(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = clamped - mins * 60;
  return `${String(mins).padStart(2, "0")}:${secs.toFixed(1).padStart(4, "0")}`;
}
