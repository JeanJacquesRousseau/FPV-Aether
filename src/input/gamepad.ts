import type { RawGamepadSnapshot } from "./types";

export function readPreferredGamepad(): RawGamepadSnapshot {
  const empty: RawGamepadSnapshot = {
    connected: false,
    id: "",
    mapping: "",
    axes: [],
    buttons: [],
    timestamp: 0,
  };
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
    return empty;
  }
  const pads = navigator.getGamepads();
  let fallback: Gamepad | null = null;
  for (const pad of pads) {
    if (!pad) continue;
    if (!fallback) fallback = pad;
    if (isDualShock4(pad.id)) {
      return snapshot(pad);
    }
  }
  return fallback ? snapshot(fallback) : empty;
}

export function isDualShock4(id: string): boolean {
  const lower = id.toLowerCase();
  return (
    lower.includes("dualshock") ||
    lower.includes("wireless controller") ||
    lower.includes("054c") ||
    lower.includes("sony")
  );
}

function snapshot(pad: Gamepad): RawGamepadSnapshot {
  return {
    connected: true,
    id: pad.id,
    mapping: pad.mapping,
    axes: [...pad.axes],
    buttons: pad.buttons.map((button) => button.pressed || button.value > 0.5),
    timestamp: pad.timestamp,
  };
}
