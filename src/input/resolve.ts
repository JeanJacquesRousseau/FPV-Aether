import {
  cloneBindings,
  defaultBindingsForPad,
  loadPadBindings,
  padHasKnownProfile,
  type GamepadBindings,
} from "./bindings";
import type { KeyValueStore } from "./settings";
import { AXIS_NAMES, type AxisName, type InputSettings, type RawGamepadSnapshot } from "./types";

export interface ResolvedInputConfig {
  axes: Record<AxisName, number>;
  hardwareInvert: Record<AxisName, boolean>;
  userInvert: Record<AxisName, boolean>;
  buttons: InputSettings["buttons"];
  needsBind: boolean;
}

/**
 * defaults < mapping profile < per-pad bindings < user overrides.
 * User invert and buttons always apply.
 */
export function resolveInputConfig(
  settings: InputSettings,
  pad: RawGamepadSnapshot,
  store: KeyValueStore | null,
): ResolvedInputConfig {
  const profile = defaultBindingsForPad(pad);
  const saved = store && pad.id ? loadPadBindings(store, pad.id, pad) : null;
  const hardware = saved ?? profile;
  const userInvert = {} as Record<AxisName, boolean>;
  const hardwareInvert = {} as Record<AxisName, boolean>;
  for (const name of AXIS_NAMES) {
    hardwareInvert[name] = hardware.invert[name];
    userInvert[name] = settings.axes[name].invert;
  }
  return {
    axes: { ...hardware.axes },
    hardwareInvert,
    userInvert,
    buttons: { ...settings.buttons },
    needsBind: padNeedsBind(pad, store),
  };
}

export function composedInvert(hardwareInvert: boolean, userInvert: boolean): boolean {
  return hardwareInvert !== userInvert;
}

export function padNeedsBind(pad: RawGamepadSnapshot, store: KeyValueStore | null): boolean {
  if (!pad.connected || !pad.id) return false;
  if (store && loadPadBindings(store, pad.id, pad)) return false;
  if (pad.mapping === "standard") return false;
  if (padHasKnownProfile(pad)) return false;
  return true;
}

export function bindingsFromResolved(resolved: ResolvedInputConfig, current: GamepadBindings): GamepadBindings {
  const next = cloneBindings(current);
  next.axes = { ...resolved.axes };
  next.invert = { ...resolved.hardwareInvert };
  next.buttons = { ...resolved.buttons };
  return next;
}
