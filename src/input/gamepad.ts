import type { RawGamepadSnapshot } from "./types";
import { isDualShock4Id } from "./bindings";

export function emptyGamepadSnapshot(): RawGamepadSnapshot {
  return {
    connected: false,
    id: "",
    mapping: "",
    axes: [],
    buttons: [],
    timestamp: 0,
    index: -1,
  };
}

export function gamepadApiAvailable(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.getGamepads === "function";
}

export function listGamepads(): RawGamepadSnapshot[] {
  if (!gamepadApiAvailable()) return [];
  const pads = navigator.getGamepads();
  const result: RawGamepadSnapshot[] = [];
  for (let index = 0; index < pads.length; index++) {
    const pad = pads[index];
    if (!pad) continue;
    result.push(snapshot(pad, index));
  }
  return result;
}

/** Standard mapping, or a Sony DS4 / DualSense vendor and product parsed from the id. */
export function isReconnectPad(pad: Pick<RawGamepadSnapshot, "id" | "mapping" | "connected">): boolean {
  if (!pad.connected) return false;
  if (pad.mapping === "standard") return true;
  const id = pad.id.toLowerCase();
  if (!id.includes("054c")) return false;
  return id.includes("05c4") || id.includes("09cc") || id.includes("0ce6");
}

export function readPreferredGamepad(latched?: { index: number; id: string } | null): RawGamepadSnapshot {
  const pads = listGamepads();
  if (latched) {
    const match = pads.find((pad) => pad.index === latched.index && pad.id === latched.id);
    if (match) return match;
    const replacement = pads.find((pad) => isReconnectPad(pad));
    if (replacement) return replacement;
    return emptyGamepadSnapshot();
  }
  let fallback: RawGamepadSnapshot | null = null;
  for (const pad of pads) {
    if (!pad.connected) continue;
    if (!fallback) fallback = pad;
    if (isDualShock4(pad.id)) return pad;
  }
  return fallback ?? emptyGamepadSnapshot();
}

export function isDualShock4(id: string): boolean {
  return isDualShock4Id(id);
}

function snapshot(pad: Gamepad, index: number): RawGamepadSnapshot {
  return {
    connected: pad.connected !== false,
    id: pad.id,
    mapping: pad.mapping,
    axes: [...pad.axes],
    buttons: pad.buttons.map((button) => button.pressed || button.value > 0.5),
    timestamp: pad.timestamp,
    index,
  };
}
