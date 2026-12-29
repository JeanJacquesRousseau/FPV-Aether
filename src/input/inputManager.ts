import { PHYSICS_DT } from "../sim/loop";
import {
  cloneBindings,
  defaultBindingsForPad,
  dropPadSlot,
  loadPadBindings,
  mappingReadable,
  IDENTIFY_HINT,
  dropConfirmedLayout,
  observeRestProof,
  savePadBindings,
  setMappingLocked,
  type GamepadBindings,
} from "./bindings";
import { CalibrationSession } from "./calibration";
import { gamepadApiAvailable, listGamepads, readPreferredGamepad } from "./gamepad";
import { GamepadWatch } from "./gamepadWatch";
import { KeyboardInput } from "./keyboard";
import { processAxis, stepIncrementalThrottle, throttleFromAxis } from "./mapping";
import { composedInvert, resolveInputConfig } from "./resolve";
import type { KeyValueStore } from "./settings";
import type { InputSettings, ProcessedInput, RawGamepadSnapshot } from "./types";
import { AXIS_NAMES } from "./types";

export interface PilotCommand {
  throttle: number;
  roll: number;
  pitch: number;
  yaw: number;
  armToggle: boolean;
  reset: boolean;
  cameraToggle: boolean;
  debugToggle: boolean;
}

export const ARM_THROTTLE_MAX = 0.05;
export const DEFAULT_FAILSAFE_GRACE_S = 0.3;

export interface InputManagerOptions {
  store?: KeyValueStore | null;
  readPad?: () => RawGamepadSnapshot;
  now?: () => number;
  failsafeGraceS?: number;
}

export class InputManager {
  readonly keyboard: KeyboardInput;
  readonly calibration = new CalibrationSession();
  private settings: InputSettings;
  private incrementalThrottle = 0;
  private armed = false;
  private prevButtons: boolean[] = [];
  private lastProcessed: ProcessedInput | null = null;
  private lastCommand: PilotCommand | null = null;
  private latchedEvents = { reset: false, cameraToggle: false, debugToggle: false };
  private readonly store: KeyValueStore | null;
  private readonly readPad: () => RawGamepadSnapshot;
  private readonly now: () => number;
  private readonly failsafeGraceS: number;
  private bindings: GamepadBindings = defaultBindingsForPad({ id: "", mapping: "standard", axes: [0, 0, 0, 0] });
  private readonly watch = new GamepadWatch();
  private latchedPad: { index: number; id: string } | null = null;
  private failsafe = false;
  private failsafeStage: 0 | 1 | 2 = 0;
  private lossStartedMs: number | null = null;
  private requireRearm = false;
  private armBlockReason: string | null = null;
  private timestampWarning = false;
  private armPrevByPad = new Map<string, boolean>();
  private armReleasedSinceGate = new Map<string, boolean>();
  private lastArmPadKey = "";
  private readonly slotShapes = new Map<string, string>();
  private lastPadPresent = false;
  private keyboardArmReleased = false;
  private lastPresentMs: number | null = null;
  private lastSampleMs: number | null = null;
  private eventLossStartMs: number | null = null;
  private lockedBindings: GamepadBindings | null = null;
  private lockedShape: { axes: number; buttons: number; mapping: string } | null = null;
  private reseedArmEdge = false;

  constructor(settings: InputSettings, target: Window = window, options: InputManagerOptions = {}) {
    this.settings = settings;
    this.keyboard = new KeyboardInput(target);
    this.store = options.store ?? null;
    this.readPad = options.readPad ?? (() => readPreferredGamepad(this.armed ? this.latchedPad : null));
    this.now = options.now ?? (() => (typeof performance === "undefined" ? Date.now() : performance.now()));
    this.failsafeGraceS = options.failsafeGraceS ?? DEFAULT_FAILSAFE_GRACE_S;
    this.beginArmGate();
    target.addEventListener("gamepadconnected", (event) => {
      this.watch.noteConnected(event.gamepad.id, event.gamepad.index);
      this.onPadSlotChanged(event.gamepad.id);
    });
    target.addEventListener("gamepaddisconnected", (event) => {
      this.watch.noteDisconnected(event.gamepad.id, event.gamepad.index);
      const latched = this.latchedPad;
      const matchesLatched =
        latched !== null && event.gamepad.id === latched.id && event.gamepad.index === latched.index;
      if (this.armed && matchesLatched && this.eventLossStartMs === null) {
        this.eventLossStartMs = this.now();
        dropConfirmedLayout(event.gamepad.id, event.gamepad.index);
      } else if (!this.armed && event.gamepad.id) {
        dropPadSlot(event.gamepad.id, event.gamepad.index);
      }
      this.onPadSlotChanged(event.gamepad.id);
    });
  }

  setSettings(settings: InputSettings): void {
    this.settings = settings;
  }

  getSettings(): InputSettings {
    return this.settings;
  }

  getBindings(): GamepadBindings {
    return cloneBindings(this.bindings);
  }

  isArmed(): boolean {
    return this.armed;
  }

  isFailsafe(): boolean {
    return this.failsafe;
  }

  getArmBlockReason(): string | null {
    return this.armBlockReason;
  }

  needsBind(): boolean {
    const pad = this.readPad();
    return resolveInputConfig(this.settings, pad, this.store).needsBind;
  }

  getOsdHint(): string | null {
    if (this.failsafe) return "RX LOSS / FAILSAFE";
    if (this.needsBind()) return IDENTIFY_HINT;
    if (this.armBlockReason) return this.armBlockReason;
    if (!gamepadApiAvailable() && !this.readPad().connected) return "GAMEPAD API UNAVAILABLE";
    if (!this.readPad().connected) return "CONNECT CONTROLLER / PRESS ANY BUTTON";
    if (this.timestampWarning) return "CONTROLLER TIMESTAMP STALE";
    return null;
  }

  setArmed(armed: boolean): void {
    this.armed = armed;
  }

  resetFlightState(): void {
    const lossStarted =
      this.failsafeStage !== 0 ||
      this.eventLossStartMs !== null ||
      this.lossStartedMs !== null ||
      (this.armed && this.latchedPad !== null && !this.lastPadPresent);
    if (lossStarted && this.latchedPad) dropConfirmedLayout(this.latchedPad.id, this.latchedPad.index);
    this.armed = false;
    this.incrementalThrottle = 0;
    this.latchedPad = null;
    this.watch.reset();
    this.beginArmGate();
    this.lockedBindings = null;
    this.lockedShape = null;
    this.eventLossStartMs = null;
    this.failsafe = false;
    this.failsafeStage = 0;
    this.lossStartedMs = null;
    this.requireRearm = false;
    this.armBlockReason = null;
    setMappingLocked(false);
  }

  getLastProcessed(): ProcessedInput | null {
    return this.lastProcessed;
  }

  startBindAxes(): void {
    const pad = this.readPad();
    this.syncBindings(pad);
    this.calibration.startBind(pad, this.bindings);
  }

  sample(dt = PHYSICS_DT): PilotCommand {
    const sampleNow = this.now();
    if (
      this.armed &&
      this.lastSampleMs !== null &&
      (sampleNow - this.lastSampleMs) / 1000 > this.failsafeGraceS
    ) {
      if (this.latchedPad) dropConfirmedLayout(this.latchedPad.id, this.latchedPad.index);
      this.enterFailsafeStage2();
    }
    this.lastSampleMs = sampleNow;

    const pad = this.readPad();
    this.lastPadPresent = pad.connected;
    if (this.armed && pad.connected && pad.id && this.latchedPad === null) {
      this.latchedPad = { index: pad.index, id: pad.id };
      this.watch.latch(pad.id, pad.index);
      this.lockedShape = { axes: pad.axes.length, buttons: pad.buttons.length, mapping: pad.mapping };
    }
    const presence = this.watch.observe(pad, this.now());
    this.timestampWarning = presence.timestampWarning;
    this.notePadConnection(pad);
    setMappingLocked(this.armed);
    const savedBinding = Boolean(this.store && pad.id && loadPadBindings(this.store, pad.id, pad));
    observeRestProof(pad, this.now(), savedBinding);

    if (pad.connected && pad.id && !presence.lost) {
      this.lastPresentMs = this.now();
    }

    const shapeLoss =
      this.armed &&
      pad.connected &&
      this.lockedBindings !== null &&
      this.lockedShape !== null &&
      (pad.axes.length !== this.lockedShape.axes ||
        pad.buttons.length !== this.lockedShape.buttons ||
        pad.mapping !== this.lockedShape.mapping) &&
      !mappingReadable(pad, this.lockedBindings);

    const padLossApplies = this.latchedPad !== null;
    if (
      this.armed &&
      padLossApplies &&
      (presence.justLost || shapeLoss || this.eventLossStartMs !== null) &&
      this.failsafeStage === 0
    ) {
      this.failsafeStage = 1;
      this.lossStartedMs = this.eventLossStartMs ?? this.lastPresentMs ?? this.now();
      if (this.latchedPad) dropConfirmedLayout(this.latchedPad.id, this.latchedPad.index);
      this.requireRearm = true;
      this.beginArmGate();
    }

    if (this.failsafeStage === 1) {
      const wallElapsedS =
        this.lossStartedMs === null ? 0 : Math.max(0, (this.now() - this.lossStartedMs) / 1000);
      const samePadBack =
        !presence.lost &&
        !shapeLoss &&
        pad.connected &&
        this.latchedPad !== null &&
        pad.id === this.latchedPad.id &&
        pad.index === this.latchedPad.index;
      // Wall-clock grace: a stalled frame that resumes after the grace disarms
      // before any physics step, even if the pad is already back.
      if (wallElapsedS >= this.failsafeGraceS) {
        this.enterFailsafeStage2();
      } else if (samePadBack) {
        this.failsafeStage = 0;
        this.lossStartedMs = null;
        this.eventLossStartMs = null;
        this.requireRearm = false;
        this.failsafe = false;
      } else if (this.keyboard.takeReset()) {
        this.resetFlightState();
        this.latchedEvents.reset = true;
      } else if (this.lastCommand) {
        return this.holdLastCommand(pad);
      }
    }

    this.syncBindings(pad);
    if (this.armed && this.lockedBindings) this.bindings = cloneBindings(this.lockedBindings);
    if (this.calibration.phase === "bind") {
      const finished = this.calibration.observeBind(pad);
      if (finished && pad.id) {
        this.bindings = cloneBindings(this.calibration.bindings);
        if (this.store) savePadBindings(this.store, pad.id, this.bindings, pad);
      }
    }
    this.calibration.observeRange(pad, this.bindings);
    const keys = this.keyboard.sample();
    const resolved = resolveInputConfig(this.settings, pad, this.store);
    if (this.armed && this.lockedBindings) {
      resolved.axes = { ...this.lockedBindings.axes };
      resolved.hardwareInvert = { ...this.lockedBindings.invert };
      resolved.needsBind = false;
    }

    const processedAxes = { throttle: 0, yaw: 0, pitch: 0, roll: 0 };
    if (pad.connected && !resolved.needsBind) {
      for (const name of AXIS_NAMES) {
        const raw = pad.axes[resolved.axes[name]] ?? 0;
        processedAxes[name] = processAxis(raw, this.settings.calibration[name], {
          ...this.settings.axes[name],
          invert: composedInvert(resolved.hardwareInvert[name], resolved.userInvert[name]),
        });
      }
    }

    const padActive =
      pad.connected &&
      (Math.abs(processedAxes.throttle) > 0 ||
        Math.abs(processedAxes.yaw) > 0 ||
        Math.abs(processedAxes.pitch) > 0 ||
        Math.abs(processedAxes.roll) > 0 ||
        pad.buttons.some(Boolean));

    let roll = processedAxes.roll;
    let pitch = processedAxes.pitch;
    let yaw = processedAxes.yaw;
    let throttleAxis = processedAxes.throttle;
    let source: ProcessedInput["source"] = pad.connected ? "gamepad" : "none";
    let keyboardActive = false;

    if (!padActive && (keys.anyFlightKey || keys.throttleUp || keys.throttleDown || !pad.connected)) {
      if (this.lastProcessed?.source === "gamepad") this.incrementalThrottle = 0;
      roll = keys.roll;
      pitch = keys.pitch;
      yaw = keys.yaw;
      const axis = (keys.throttleUp ? 1 : 0) + (keys.throttleDown ? -1 : 0);
      this.incrementalThrottle = stepIncrementalThrottle(
        this.incrementalThrottle,
        axis,
        dt,
        this.settings.incrementalRate,
      );
      keyboardActive = keys.anyFlightKey || keys.throttleUp || keys.throttleDown;
      source = keyboardActive || !pad.connected ? "keyboard" : source;
      throttleAxis = 0;
    }

    let throttle: number;
    if (resolved.needsBind && pad.connected) {
      throttle = 0;
      this.incrementalThrottle = 0;
    } else if (source === "keyboard" || this.settings.throttleMode === "incremental") {
      if (source !== "keyboard") {
        this.incrementalThrottle = stepIncrementalThrottle(
          this.incrementalThrottle,
          throttleAxis,
          dt,
          this.settings.incrementalRate,
        );
      }
      throttle = this.incrementalThrottle;
    } else {
      throttle = throttleFromAxis(throttleAxis, this.settings.throttleMode);
      this.incrementalThrottle = throttle;
    }

    const armToggle = this.consumeArmEdge(pad, resolved.buttons.arm, keys.armPressed);
    const reset = this.buttonEdge(pad, resolved.buttons.reset) || keys.resetPressed;
    const cameraToggle = this.buttonEdge(pad, resolved.buttons.camera) || keys.cameraPressed;
    const debugToggle = this.buttonEdge(pad, resolved.buttons.debug) || keys.debugPressed;
    this.prevButtons = pad.buttons;

    const stickThrottle = throttle;
    if (this.failsafe) {
      throttle = 0;
      this.armed = false;
      this.incrementalThrottle = 0;
    }

    if (this.armBlockReason === "BIND AXES" && !resolved.needsBind) this.armBlockReason = null;
    if (this.armBlockReason === "THROTTLE" && stickThrottle <= ARM_THROTTLE_MAX) this.armBlockReason = null;

    if (armToggle) {
      this.tryArm(pad, stickThrottle, source, resolved.needsBind, presence.lost);
    }
    if (reset) {
      this.resetFlightState();
      this.latchedEvents.reset = true;
    }
    if (cameraToggle) this.latchedEvents.cameraToggle = true;
    if (debugToggle) this.latchedEvents.debugToggle = true;

    this.lastProcessed = {
      throttle,
      yaw,
      pitch,
      roll,
      armed: this.armed,
      raw: pad,
      processedAxes,
      keyboardActive,
      source,
    };

    const command = {
      throttle,
      roll,
      pitch,
      yaw,
      armToggle,
      reset,
      cameraToggle,
      debugToggle,
    };
    this.lastCommand = command;
    return command;
  }

  peekPad(): RawGamepadSnapshot {
    return this.readPad();
  }

  consumeLatchedEvents(): { reset: boolean; cameraToggle: boolean; debugToggle: boolean } {
    const events = { ...this.latchedEvents };
    this.latchedEvents = { reset: false, cameraToggle: false, debugToggle: false };
    return events;
  }

  persistCurrentBindings(): void {
    const pad = this.readPad();
    if (this.store && pad.id) savePadBindings(this.store, pad.id, this.bindings, pad);
  }

  private tryArm(
    pad: RawGamepadSnapshot,
    stickThrottle: number,
    source: ProcessedInput["source"],
    needsBind: boolean,
    lost: boolean,
  ): void {
    if (this.armed) {
      this.armed = false;
      this.latchedPad = null;
      this.watch.reset();
      this.armBlockReason = null;
      this.beginArmGate();
      this.lockedBindings = null;
      this.lockedShape = null;
      setMappingLocked(false);
      return;
    }
    if (needsBind && source === "gamepad") {
      this.armBlockReason = "BIND AXES";
      return;
    }
    if (stickThrottle > ARM_THROTTLE_MAX) {
      this.armBlockReason = "THROTTLE";
      return;
    }
    if (this.requireRearm && !pad.connected && source !== "keyboard") {
      this.armBlockReason = "RX LOSS / FAILSAFE";
      return;
    }
    void lost;
    this.armed = true;
    this.failsafe = false;
    this.failsafeStage = 0;
    this.requireRearm = false;
    this.armBlockReason = null;
    setMappingLocked(true);
    this.lockedBindings = cloneBindings(this.bindings);
    this.lockedShape = pad.connected
      ? { axes: pad.axes.length, buttons: pad.buttons.length, mapping: pad.mapping }
      : null;
    if (pad.connected) {
      this.latchedPad = { index: pad.index, id: pad.id };
      this.watch.latch(pad.id, pad.index);
    }
  }

  private enterFailsafeStage2(): void {
    this.failsafe = true;
    this.failsafeStage = 2;
    this.requireRearm = true;
    this.lossStartedMs = null;
    this.eventLossStartMs = null;
    this.lockedBindings = null;
    this.lockedShape = null;
    this.armed = false;
    this.incrementalThrottle = 0;
    const lostId = this.latchedPad?.id;
    const lostIndex = this.latchedPad?.index;
    this.latchedPad = null;
    this.watch.reset();
    this.beginArmGate();
    if (lostId) dropConfirmedLayout(lostId, lostIndex);
    setMappingLocked(false);
  }

  private holdLastCommand(pad: RawGamepadSnapshot): PilotCommand {
    const held = this.lastCommand!;
    this.lastProcessed = {
      throttle: held.throttle,
      yaw: held.yaw,
      pitch: held.pitch,
      roll: held.roll,
      armed: true,
      raw: pad,
      processedAxes: this.lastProcessed?.processedAxes ?? { throttle: 0, yaw: 0, pitch: 0, roll: 0 },
      keyboardActive: false,
      source: "gamepad",
    };
    return { ...held, armToggle: false, reset: false, cameraToggle: false, debugToggle: false };
  }

  private syncBindings(pad: RawGamepadSnapshot): void {
    if (!pad.connected) return;
    const resolved = resolveInputConfig(this.settings, pad, this.store);
    this.bindings = {
      axes: { ...resolved.axes },
      invert: { ...resolved.hardwareInvert },
      buttons: { ...resolved.buttons },
    };
  }

  private onPadSlotChanged(padId: string): void {
    this.reseedArmEdge = true;
    this.armPrevByPad.clear();
    this.beginArmGate();
    void padId;
  }

  private notePadConnection(pad: RawGamepadSnapshot): void {
    if (this.armed) return;
    const live = listGamepads();
    if (pad.connected && pad.id && !live.some((item) => item.index === pad.index && item.id === pad.id)) {
      live.push(pad);
    }
    const seen = new Set<string>();
    for (const item of live) {
      if (!item.id) continue;
      const slot = `${item.index}\0${item.id}`;
      seen.add(slot);
      const shape = `${item.axes.length}|${item.buttons.length}|${item.mapping}`;
      const previous = this.slotShapes.get(slot);
      if (previous !== undefined && previous !== shape) dropPadSlot(item.id, item.index);
      this.slotShapes.set(slot, shape);
    }
    for (const slot of [...this.slotShapes.keys()]) {
      if (seen.has(slot)) continue;
      const split = slot.indexOf("\0");
      const index = Number(slot.slice(0, split));
      const id = slot.slice(split + 1);
      dropPadSlot(id, index);
      this.slotShapes.delete(slot);
    }
    this.lastPadPresent = pad.connected;
  }

  private beginArmGate(): void {
    this.armReleasedSinceGate.clear();
    this.keyboardArmReleased = false;
  }

  private consumeArmEdge(pad: RawGamepadSnapshot, armButton: number, keyboardPressed: boolean): boolean {
    let padEdge = false;
    if (pad.connected) {
      const key = `${pad.index}:${pad.id}`;
      if (key !== this.lastArmPadKey || this.reseedArmEdge) {
        // A reconnect seeds the previous state from the current press, so a held button is not an edge.
        this.armPrevByPad.delete(key);
        this.lastArmPadKey = key;
        this.reseedArmEdge = false;
      }
      const down = pad.buttons[armButton] === true;
      if (!down) this.armReleasedSinceGate.set(key, true);
      if (!this.armPrevByPad.has(key)) {
        // First sight of this pad: a button already held is not a fresh press.
        this.armPrevByPad.set(key, down);
      } else {
        const was = this.armPrevByPad.get(key) === true;
        padEdge = down && !was && this.armReleasedSinceGate.get(key) === true;
        this.armPrevByPad.set(key, down);
      }
    } else {
      this.lastArmPadKey = "";
    }

    // Keyboard arm is already a keydown edge. After a disarm or failsafe, ignore a press
    // until a sample arrives with Space up, then require a new keydown.
    if (!keyboardPressed) this.keyboardArmReleased = true;
    const keyboardEdge = keyboardPressed && this.keyboardArmReleased;
    if (keyboardEdge) this.keyboardArmReleased = false;
    return padEdge || keyboardEdge;
  }

  private buttonEdge(pad: RawGamepadSnapshot, index: number): boolean {
    const pressed = pad.buttons[index] === true;
    const was = this.prevButtons[index] === true;
    return pressed && !was;
  }
}
