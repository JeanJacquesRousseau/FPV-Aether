import { AXIS_NAMES, type AxisName, type ButtonBindings, type RawGamepadSnapshot } from "./types";
import type { KeyValueStore } from "./settings";

export interface GamepadBindings {
  axes: Record<AxisName, number>;
  invert: Record<AxisName, boolean>;
  buttons: ButtonBindings;
}

export const BINDINGS_KEY = "aether-fpv-gamepad-bindings-v1";

const DEFAULT_BUTTONS: ButtonBindings = {
  arm: 0,
  reset: 1,
  camera: 2,
  debug: 8,
  rth: 3,
};

/** Standard Gamepad mapping, mode 2: LX yaw, LY throttle, RX roll, RY pitch. */
export const STANDARD_BINDINGS: GamepadBindings = {
  axes: { yaw: 0, throttle: 1, roll: 2, pitch: 3 },
  invert: { throttle: true, yaw: false, pitch: true, roll: false },
  buttons: { ...DEFAULT_BUTTONS },
};

/**
 * DualShock 4 over Bluetooth on some stacks reports mapping "" and inserts
 * analog triggers into the axis list: LX, LY, RX, L2, RY, R2.
 */
export const DS4_BT_RX_THEN_L2: GamepadBindings = {
  axes: { yaw: 0, throttle: 1, roll: 2, pitch: 4 },
  invert: { throttle: true, yaw: false, pitch: true, roll: false },
  buttons: { ...DEFAULT_BUTTONS },
};

/**
 * Alternate non-standard DS4 layout: LX, LY, L2, RX, RY, R2.
 */
export const DS4_BT_L2_THEN_RX: GamepadBindings = {
  axes: { yaw: 0, throttle: 1, roll: 3, pitch: 4 },
  invert: { throttle: true, yaw: false, pitch: true, roll: false },
  buttons: { ...DEFAULT_BUTTONS },
};

export function isDualShock4Id(id: string): boolean {
  const lower = id.toLowerCase();
  return (
    lower.includes("dualshock") ||
    lower.includes("wireless controller") ||
    lower.includes("054c") ||
    lower.includes("sony")
  );
}

export function isDualShock4Product(id: string): boolean {
  const lower = id.toLowerCase();
  return (
    isDualShock4Id(id) &&
    (lower.includes("05c4") || lower.includes("09cc") || lower.includes("0ba0") || lower.includes("dualshock"))
  );
}

/**
 * Choose a default profile from mapping and id. Standard mapping always wins.
 * Non-standard DS4 ids with 6+ axes use the common Bluetooth trigger layout.
 */
const REST_NEAR_ZERO = 0.35;
const TRIGGER_REST = -0.65;

function near(value: number | undefined, target: number, tolerance: number): boolean {
  return typeof value === "number" && Math.abs(value - target) <= tolerance;
}

/**
 * Fingerprint a resting non-standard DS4 Bluetooth pad.
 * RX_THEN_L2: LX LY RX L2 RY R2
 * L2_THEN_RX: LX LY L2 RX RY R2
 * Triggers rest near -1; sticks rest near 0.
 */
export function fingerprintDs4BtProfile(
  pad: Pick<RawGamepadSnapshot, "id" | "mapping" | "axes">,
): GamepadBindings | null {
  if (pad.mapping === "standard") return null;
  if (!(isDualShock4Product(pad.id) || (isDualShock4Id(pad.id) && pad.mapping === ""))) return null;
  if (pad.axes.length < 6) return null;

  const axes = pad.axes;
  const sticksCentered = (indices: number[]) => indices.every((index) => near(axes[index], 0, REST_NEAR_ZERO));
  const triggersRest = (indices: number[]) => indices.every((index) => near(axes[index], -1, 1 + TRIGGER_REST));

  const rxThenL2 = sticksCentered([0, 1, 2, 4]) && triggersRest([3, 5]);
  const l2ThenRx = sticksCentered([0, 1, 3, 4]) && triggersRest([2, 5]);
  if (rxThenL2 === l2ThenRx) return null;
  return cloneBindings(rxThenL2 ? DS4_BT_RX_THEN_L2 : DS4_BT_L2_THEN_RX);
}

const fingerprintedProfiles = new Map<string, GamepadBindings>();
let mappingLocked = false;

type FingerprintPad = Pick<RawGamepadSnapshot, "id" | "mapping" | "axes"> & {
  buttons?: RawGamepadSnapshot["buttons"];
  index?: number;
};

/** Cache identity includes slot and shape so two pads that share an id cannot reuse a layout. */
export function fingerprintCacheKey(pad: FingerprintPad): string {
  const buttons = pad.buttons?.length ?? 0;
  const index = pad.index ?? 0;
  return `${index}|${pad.id}|${pad.axes.length}|${buttons}|${pad.mapping}`;
}

function keyMatchesSlot(key: string, padId: string, index?: number): boolean {
  const parts = key.split("|");
  if (parts.length < 2 || parts[1] !== padId) return false;
  if (index === undefined) return true;
  return parts[0] === String(index);
}

function clearProofKey(key: string): void {
  lastAxesByKey.delete(key);
  proofByKey.delete(key);
}

/** While armed, mapping must not be re-detected or replaced. */
export function setMappingLocked(locked: boolean): void {
  mappingLocked = locked;
}

/** Clear every cached layout and unlock mapping. Tests use this between cases. */
export function clearFingerprintedProfiles(): void {
  fingerprintedProfiles.clear();
  mappingLocked = false;
  lastAxesByKey.clear();
  proofByKey.clear();
}

/** Forget a cached layout so a later disarmed connect can fingerprint again. */
export function forgetFingerprintedProfile(padId: string, index?: number): void {
  if (mappingLocked || !padId) return;
  dropPadSlot(padId, index);
}

/** Drop the cached layout and proof for one pad slot, or for every slot with this id. */
export function dropPadSlot(padId: string, index?: number): void {
  if (!padId) return;
  for (const key of [...fingerprintedProfiles.keys()]) {
    if (keyMatchesSlot(key, padId, index)) fingerprintedProfiles.delete(key);
  }
  for (const key of [...proofByKey.keys()]) {
    if (keyMatchesSlot(key, padId, index)) clearProofKey(key);
  }
  for (const key of [...lastAxesByKey.keys()]) {
    if (keyMatchesSlot(key, padId, index)) lastAxesByKey.delete(key);
  }
}

/** Drop cached layouts for this pad slot so the next disarmed connect fingerprints again. */
export function beginFingerprintConnect(padId: string, index?: number): void {
  forgetFingerprintedProfile(padId, index);
}

export function padHasKnownProfile(pad: FingerprintPad): boolean {
  if (pad.mapping === "standard") return true;
  return resolveFingerprintedProfile(pad) !== null;
}

export function defaultBindingsForPad(pad: FingerprintPad): GamepadBindings {
  if (pad.mapping === "standard") {
    return cloneBindings(STANDARD_BINDINGS);
  }
  const fingerprinted = resolveFingerprintedProfile(pad);
  if (fingerprinted) return fingerprinted;
  return cloneBindings(STANDARD_BINDINGS);
}

export const REST_PROOF_MS = 500;
const PROOF_STICK_REST = 0.1;
const PROOF_TRIGGER_REST = 0.1;

const CANDIDATE_PROFILES = [
  { id: "rx-then-l2", bindings: DS4_BT_RX_THEN_L2, sticks: [0, 1, 2, 4], triggers: [3, 5] },
  { id: "l2-then-rx", bindings: DS4_BT_L2_THEN_RX, sticks: [0, 1, 3, 4], triggers: [2, 5] },
] as const;

const lastAxesByKey = new Map<string, number[]>();

interface PadProof {
  /** Unique rest layout observed as the first pose of this connection, if any. */
  originRest: string | null;
  /** Unique rest held across two samples after the connection started elsewhere. */
  stableRest: string | null;
  /** Profile whose trigger travel began from that origin rest. */
  travelProfile: string | null;
  anchors: Array<number | null>;
}

const proofByKey = new Map<string, PadProof>();

export const IDENTIFY_HINT = "BIND AXES — press L2 / R2 once to identify your controller";

function profileAtRest(axes: number[], profile: (typeof CANDIDATE_PROFILES)[number]): boolean {
  const sticksRest = profile.sticks.every((index) => near(axes[index], 0, PROOF_STICK_REST));
  const triggersRest = profile.triggers.every((index) => near(axes[index], -1, PROOF_TRIGGER_REST));
  return sticksRest && triggersRest;
}

function uniqueRestProfile(axes: number[]): (typeof CANDIDATE_PROFILES)[number] | null {
  const matched = CANDIDATE_PROFILES.filter((profile) => profileAtRest(axes, profile));
  return matched.length === 1 ? matched[0]! : null;
}

function sticksCentered(axes: number[], profile: (typeof CANDIDATE_PROFILES)[number]): boolean {
  return profile.sticks.every((index) => near(axes[index], 0, PROOF_STICK_REST));
}

/**
 * Confirm a mapping "" layout only after a trigger press that started from the
 * unique rest pose seen when this pad connected.
 * A stick leaving −1, a trigger crossing 0, or a stick and trigger moving together
 * can match the other layout, so those poses stay on Bind axes.
 */
export function observeRestProof(pad: FingerprintPad, _nowMs: number, hasSavedBinding = false): void {
  if (mappingLocked || hasSavedBinding) return;
  if (!pad.id || pad.mapping !== "") return;
  if (!(isDualShock4Product(pad.id) || isDualShock4Id(pad.id))) return;
  const key = fingerprintCacheKey(pad);
  if (fingerprintedProfiles.has(key)) return;
  if (pad.axes.length < 6) {
    clearProofKey(key);
    return;
  }

  const previous = lastAxesByKey.get(key);
  lastAxesByKey.set(key, [...pad.axes]);
  const proof = proofByKey.get(key) ?? {
    originRest: null,
    stableRest: null,
    travelProfile: null,
    anchors: [null, null, null, null, null, null],
  };
  for (const index of [2, 3, 5]) {
    if (near(pad.axes[index], -1, PROOF_TRIGGER_REST)) proof.anchors[index] = pad.axes[index] ?? -1;
  }

  if (!previous) {
    proof.originRest = uniqueRestProfile(pad.axes)?.id ?? null;
    proof.travelProfile = null;
    proofByKey.set(key, proof);
    return;
  }

  const currentRest = uniqueRestProfile(pad.axes);
  const previousRest = uniqueRestProfile(previous);
  if (currentRest && previousRest?.id === currentRest.id) proof.stableRest = currentRest.id;
  const restReady = proof.originRest ?? proof.stableRest;
  if (restReady && previousRest?.id === restReady) {
    proof.travelProfile = restReady;
  }

  const origin = CANDIDATE_PROFILES.find((profile) => profile.id === proof.travelProfile);
  if (origin && sticksCentered(pad.axes, origin)) {
    const moved = origin.triggers.some((index) => {
      const anchor = proof.anchors[index];
      const after = pad.axes[index];
      return typeof anchor === "number" && typeof after === "number" && after - anchor > 0.15 && after > 0.05;
    });
    const onlyThis = CANDIDATE_PROFILES.filter((profile) => {
      if (profile.id !== origin.id) return false;
      return sticksCentered(pad.axes, profile);
    });
    if (moved && onlyThis.length === 1) {
      fingerprintedProfiles.set(key, cloneBindings(origin.bindings));
      clearProofKey(key);
      return;
    }
  } else if (origin && !sticksCentered(pad.axes, origin)) {
    // A stick moved with the trigger. That pose can match the other layout.
    proof.travelProfile = null;
  }

  proofByKey.set(key, proof);
}

export function resetRestProof(): void {
  lastAxesByKey.clear();
  proofByKey.clear();
}

/** Drop a confirmed layout even while the mapping is locked, so the next arm needs a fresh confirmation. */
export function dropConfirmedLayout(padId: string, index?: number): void {
  dropPadSlot(padId, index);
}

/** Clear fingerprint cache, rest proof, and the armed mapping lock. Tests call this between cases. */
export function resetInputState(): void {
  fingerprintedProfiles.clear();
  lastAxesByKey.clear();
  proofByKey.clear();
  mappingLocked = false;
}

export function mappingReadable(
  pad: Pick<RawGamepadSnapshot, "axes" | "buttons">,
  bindings: GamepadBindings,
): boolean {
  const axesFit = AXIS_NAMES.every((name) => bindings.axes[name] < pad.axes.length);
  // Debug and RTH may sit above a short test pad's button list. Axis readability
  // plus the arm/reset/camera buttons is enough to keep a locked layout.
  const buttonsFit = (["arm", "reset", "camera"] as const).every(
    (name) => bindings.buttons[name] < pad.buttons.length,
  );
  return axesFit && buttonsFit;
}

function shapeMatches(
  pad: Pick<RawGamepadSnapshot, "axes" | "buttons" | "mapping">,
  shape: unknown,
): boolean {
  if (!isRecord(shape)) return true;
  return shape.axes === pad.axes.length && shape.buttons === pad.buttons.length && shape.mapping === pad.mapping;
}

function resolveFingerprintedProfile(pad: FingerprintPad): GamepadBindings | null {
  const key = pad.id ? fingerprintCacheKey(pad) : "";
  if (key && fingerprintedProfiles.has(key) && pad.mapping !== "standard") {
    return cloneBindings(fingerprintedProfiles.get(key)!);
  }
  // Unconfirmed layouts are not cached and are not treated as known.
  return null;
}

export function cloneBindings(bindings: GamepadBindings): GamepadBindings {
  return {
    axes: { ...bindings.axes },
    invert: { ...bindings.invert },
    buttons: { ...bindings.buttons },
  };
}

export function readBoundAxis(pad: RawGamepadSnapshot, bindings: GamepadBindings, name: AxisName): number {
  return pad.axes[bindings.axes[name]] ?? 0;
}

export function loadPadBindings(
  store: KeyValueStore,
  padId: string,
  pad?: Pick<RawGamepadSnapshot, "axes" | "buttons" | "mapping">,
): GamepadBindings | null {
  if (!padId) return null;
  const raw = store.getItem(BINDINGS_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const entry = parsed[padId];
    const bindings = parseBindings(entry);
    if (!bindings) return null;
    if (pad) {
      if (isRecord(entry) && !shapeMatches(pad, entry.shape)) return null;
      if (!mappingReadable(pad, bindings)) return null;
    }
    return bindings;
  } catch {
    return null;
  }
}

export function clearPadBindings(store: KeyValueStore, padId: string): void {
  if (!padId) return;
  const raw = store.getItem(BINDINGS_KEY);
  if (!raw) return;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return;
    delete parsed[padId];
    store.setItem(BINDINGS_KEY, JSON.stringify(parsed));
  } catch {
    store.setItem(BINDINGS_KEY, "{}");
  }
}

export function clearAllPadBindings(store: KeyValueStore): void {
  store.setItem(BINDINGS_KEY, "{}");
}

export function savePadBindings(
  store: KeyValueStore,
  padId: string,
  bindings: GamepadBindings,
  pad?: Pick<RawGamepadSnapshot, "axes" | "buttons" | "mapping">,
): void {
  if (!padId) return;
  let all: Record<string, unknown> = {};
  const raw = store.getItem(BINDINGS_KEY);
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed)) all = { ...parsed };
    } catch {
      all = {};
    }
  }
  all[padId] = {
    ...cloneBindings(bindings),
    ...(pad
      ? { shape: { axes: pad.axes.length, buttons: pad.buttons.length, mapping: pad.mapping } }
      : {}),
  };
  store.setItem(BINDINGS_KEY, JSON.stringify(all));
}

export function resolvePadBindings(
  store: KeyValueStore | null,
  pad: RawGamepadSnapshot,
): GamepadBindings {
  if (store && pad.id) {
    const saved = loadPadBindings(store, pad.id, pad);
    if (saved) return saved;
  }
  return defaultBindingsForPad(pad);
}

const BIND_THRESHOLD = 0.55;
const REST_THRESHOLD = 0.25;

export interface AxisDetectResult {
  index: number;
  invert: boolean;
  delta: number;
}

/**
 * Detect which axis moved and whether the prompted direction is negative.
 * `used` skips axes already assigned to another control.
 */
export function detectMovedAxis(
  rest: number[],
  current: number[],
  used: Iterable<number>,
  threshold = BIND_THRESHOLD,
): AxisDetectResult | null {
  const taken = new Set(used);
  let bestIndex = -1;
  let bestDelta = 0;
  const count = Math.max(rest.length, current.length);
  for (let i = 0; i < count; i++) {
    if (taken.has(i)) continue;
    const delta = (current[i] ?? 0) - (rest[i] ?? 0);
    if (Math.abs(delta) > Math.abs(bestDelta)) {
      bestDelta = delta;
      bestIndex = i;
    }
  }
  if (bestIndex < 0 || Math.abs(bestDelta) < threshold) return null;
  return { index: bestIndex, invert: bestDelta < 0, delta: bestDelta };
}

export function axesAreNearRest(rest: number[], current: number[], threshold = REST_THRESHOLD): boolean {
  const count = Math.max(rest.length, current.length);
  for (let i = 0; i < count; i++) {
    if (Math.abs((current[i] ?? 0) - (rest[i] ?? 0)) > threshold) return false;
  }
  return true;
}

export function bindPrompt(name: AxisName): string {
  switch (name) {
    case "yaw":
      return "Bind axes: move yaw fully right, then return to center.";
    case "throttle":
      return "Bind axes: move throttle fully up, then return to center.";
    case "roll":
      return "Bind axes: move roll fully right, then return to center.";
    case "pitch":
      return "Bind axes: move pitch fully back (nose up), then return to center.";
  }
}

function parseBindings(value: unknown): GamepadBindings | null {
  if (!isRecord(value) || !isRecord(value.axes) || !isRecord(value.buttons)) return null;
  const axes = {} as Record<AxisName, number>;
  const invert = { throttle: true, yaw: false, pitch: true, roll: false };
  for (const name of AXIS_NAMES) {
    const index = value.axes[name];
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0) return null;
    axes[name] = index;
    if (isRecord(value.invert) && typeof value.invert[name] === "boolean") {
      invert[name] = value.invert[name];
    }
  }
  const buttons = { ...DEFAULT_BUTTONS };
  for (const key of ["arm", "reset", "camera", "debug", "rth"] as const) {
    const index = value.buttons[key];
    if (typeof index === "number" && Number.isFinite(index)) buttons[key] = index;
  }
  if (typeof value.buttons.rth !== "number" && buttons.debug === 3) {
    buttons.rth = 3;
    buttons.debug = 8;
  }
  return { axes, invert, buttons };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
