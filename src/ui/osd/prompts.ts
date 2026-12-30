export interface PromptInput {
  armed: boolean;
  crashed: boolean;
  crashHint: string | null;
  signalLost: boolean;
  weakSignal?: boolean;
  controllerDisconnected?: boolean;
  controllerReconnected?: boolean;
  manualPadLoss?: boolean;
  batteryBand: "ok" | "low" | "critical";
  armHint: string | null;
  rth: boolean;
  rthCancelHint?: string | null;
  failsafeHover?: boolean;
  failsafeRth?: boolean;
  onGround?: boolean;
}

export interface OsdPrompt {
  text: string;
  tone: "info" | "warn" | "critical";
}

export function resolvePrompt(input: PromptInput): OsdPrompt | null {
  if (input.armHint?.startsWith("NOT LEVEL")) {
    return { text: input.armHint.slice("NOT LEVEL|".length), tone: "warn" };
  }
  if (input.crashed) {
    // The DJI FPV UM lists goggle warnings such as "Warning: Height limit reached"
    // and does not print a crash or tip-over prompt. These two lines keep those cases distinct.
    if (input.crashHint?.includes("TIP")) return { text: "Aircraft tipped over", tone: "critical" };
    const water = input.crashHint?.includes("WATER");
    return { text: water ? "Aircraft crashed in water" : "Aircraft crashed", tone: "critical" };
  }
  if (input.controllerDisconnected) {
    return {
      text: input.manualPadLoss ? "Controller disconnected — switched to Normal" : "Controller disconnected",
      tone: "critical",
    };
  }
  if (input.rthCancelHint) return { text: input.rthCancelHint, tone: "warn" };
  if (input.controllerReconnected) return { text: "Controller reconnected — centre throttle", tone: "info" };
  if (input.onGround && !input.armed) {
    return { text: "Motors locked", tone: "info" };
  }
  if (input.failsafeRth) return { text: "Failsafe RTH", tone: "critical" };
  if (input.signalLost) return { text: "Signal lost", tone: "critical" };
  if (input.rth) return { text: "Low battery RTH", tone: "critical" };
  if (input.weakSignal) return { text: "Weak signal", tone: "warn" };
  if (input.batteryBand === "critical") return { text: "Aircraft battery critically low", tone: "critical" };
  if (input.batteryBand === "low") return { text: "Aircraft battery low", tone: "warn" };
  if (input.armHint === "Leaving the Malecón area" || input.armHint === "Map boundary") {
    return { text: input.armHint, tone: "warn" };
  }
  if (!input.armed) {
    if (input.armHint === "THROTTLE") return { text: "Lower the throttle to start motors", tone: "warn" };
    if (input.armHint === "BIND AXES") return { text: "Calibrate the controller to start motors", tone: "warn" };
    // The DJI FPV manual describes starting the motors, and does not print a lock prompt.
    // "Motors locked" is the short disarmed prompt used on this HUD.
    return { text: "Motors locked", tone: "info" };
  }
  return null;
}

export function linkTone(bars: number, lost: boolean): "good" | "weak" | "critical" {
  if (lost || bars <= 1) return "critical";
  if (bars <= 2) return "weak";
  return "good";
}
