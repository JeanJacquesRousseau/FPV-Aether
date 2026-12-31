export interface PromptInput {
  armed: boolean;
  crashed: boolean;
  crashHint: string | null;
  signalLost: boolean;
  batteryBand: "ok" | "low" | "critical";
  armHint: string | null;
  rth: boolean;
  armFlash?: string | null;
}

export interface OsdPrompt {
  text: string;
  tone: "info" | "warn" | "critical";
}

export const ARM_FLASH_S = 1.5;

export function refusalPrompt(reason: string | null): OsdPrompt | null {
  if (!reason) return null;
  if (reason === "THROTTLE" || reason === "Lower throttle to arm") {
    return { text: "Lower throttle to arm", tone: "warn" };
  }
  if (reason === "NOT LEVEL" || reason.startsWith("NOT LEVEL")) {
    return { text: "Aircraft not level", tone: "warn" };
  }
  if (reason === "LOADING" || reason.startsWith("LOADING")) {
    return { text: "Loading… press Space when ready", tone: "warn" };
  }
  if (reason === "RX LOSS / FAILSAFE" || reason === "Signal lost") {
    return { text: "Signal lost", tone: "critical" };
  }
  if (reason === "BIND AXES") {
    return { text: "Calibrate the controller to start motors", tone: "warn" };
  }
  if (reason === "CRASH" || reason.startsWith("CRASH")) {
    return { text: "Reset needed", tone: "critical" };
  }
  return null;
}

export function crashClassPrompt(crashHint: string | null): OsdPrompt {
  // The DJI FPV UM lists goggle warnings such as "Warning: Height limit reached"
  // and does not print a crash or tip-over prompt. These two lines keep those cases distinct.
  if (crashHint?.includes("TIP")) return { text: "Aircraft tipped over", tone: "critical" };
  const water = crashHint?.includes("WATER");
  return { text: water ? "Aircraft crashed in water" : "Aircraft crashed", tone: "critical" };
}

export function resolvePrompt(input: PromptInput): OsdPrompt | null {
  if (input.crashed || input.crashHint?.startsWith("CRASH") || input.armHint?.startsWith("CRASH")) {
    return crashClassPrompt(input.crashHint ?? input.armHint);
  }
  const refused = refusalPrompt(input.armHint);
  if (refused && input.armHint !== "BIND AXES") return refused;
  if (input.armHint?.startsWith("NOT LEVEL")) {
    return { text: "Aircraft not level", tone: "warn" };
  }
  if (input.signalLost) return { text: "RC signal lost", tone: "critical" };
  if (input.rth) return { text: "Low battery RTH", tone: "critical" };
  if (input.batteryBand === "critical") return { text: "Aircraft battery critically low", tone: "critical" };
  if (input.batteryBand === "low") return { text: "Aircraft battery low", tone: "warn" };
  if (input.armHint === "Leaving the Malecón area" || input.armHint === "Map boundary") {
    return { text: input.armHint, tone: "warn" };
  }
  if (input.armFlash) return { text: input.armFlash, tone: "info" };
  if (!input.armed) {
    if (refused) return refused;
    if (input.armHint?.startsWith("Loading")) return { text: input.armHint, tone: "warn" };
    if (input.armHint === "THROTTLE") return { text: "Lower throttle to arm", tone: "warn" };
    if (input.armHint === "BIND AXES") return { text: "Calibrate the controller to start motors", tone: "warn" };
    // "Motors locked" is the short disarmed prompt used on this HUD.
    return { text: "Motors locked", tone: "info" };
  }
  return null;
}
