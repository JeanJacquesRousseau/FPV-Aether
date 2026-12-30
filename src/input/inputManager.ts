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
import { gamepadApiAvailable, isReconnectPad, listGamepads, readPreferredGamepad } from "./gamepad";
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
  modeToggle: boolean;
  hudToggle: boolean;
  rthPressed: boolean;
  rthHeldS: number;
  rthDown: boolean;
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
  private rthDownSinceMs: number | null = null;
  private rthHeldS = 0;
  private rthPressed = false;
  private latchedEvents = { reset: false, cameraToggle: false, debugToggle: false, modeToggle: false, hudToggle: false, tiltDeltaDeg: 0 };
  private readonly store: KeyValueStore | null;
  private readonly readPad: () => RawGamepadSnapshot;
  private readonly now: () => number;
  private readonly failsafeGraceS: number;
  private bindings: GamepadBindings = defaultBindingsForPad({ id: "", mapping: "standard", axes: [0, 0, 0, 0] });
  private readonly watch = new GamepadWatch();
  private latchedPad: { index: number; id: string } | null = null;
  private seenPad = false;
  private failsafe = false;
  private failsafeStage: 0 | 1 | 2 = 0;
  private throttleGate = false;
  private throttleCentreS = 0;
  private throttleBlendS = 0;
  private reconnectPromptUntilMs = 0;
  private switchedFromManual = false;
  private lossStartedMs: number | null = null;
  private requireRearm = false;
  private armBlockReason: string | null = null;
  private timestampWarning = false;
  private paused = false;
  private flightMode = "normal";
  private centredHover = false;
  private manualHoverThrottle = 0.58;
  private menuCaptured = false;
  private menuSticks = true;
  private waitRelease = false;
  private prevOptions = false;
  private menuRepeatAt = 0;
  private menuHoldDir = { x: 0, y: 0 };
  private prevMenuButtons: boolean[] = [];
  private lostWhilePaused = false;
  private armPrevByPad = new Map<string, boolean>();
  private armReleasedSinceGate = new Map<string, boolean>();
  private lastArmPadKey = "";
  private readonly slotShapes = new Map<string, string>();
  private lastPadPresent = false;
  private keyboardArmReleased = false;
  private lastPresentMs: number | null = null;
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
    void this.failsafeGraceS;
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

  /** Manual mode uses a centred hover stick. Normal and Sport keep altitude-hold at centre. */
  setFlightMode(mode: string): void {
    this.flightMode = mode;
  }

  setCentredHover(enabled: boolean, manualHoverThrottle = 0.5822): void {
    this.centredHover = enabled;
    this.manualHoverThrottle = manualHoverThrottle;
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

  isPadLost(): boolean {
    return this.failsafeStage === 1 || this.failsafe;
  }

  padLostForS(): number {
    if (this.lossStartedMs === null) return 0;
    return Math.max(0, (this.now() - this.lossStartedMs) / 1000);
  }

  consumeReconnectPrompt(): boolean {
    if (this.now() > this.reconnectPromptUntilMs) return false;
    return this.reconnectPromptUntilMs > 0;
  }

  isThrottleGated(): boolean {
    return this.throttleGate || this.throttleBlendS > 0;
  }

  latchThrottleGate(): void {
    this.throttleGate = true;
    this.throttleCentreS = 0;
    this.throttleBlendS = 0;
    this.reconnectPromptUntilMs = this.now() + 4000;
  }

  switchedFromManualOnLoss(): boolean {
    return this.switchedFromManual && this.isPadLost();
  }

  getArmBlockReason(): string | null {
    return this.armBlockReason;
  }

  needsBind(): boolean {
    const pad = this.readPad();
    return resolveInputConfig(this.settings, pad, this.store).needsBind;
  }

  getOsdHint(): string | null {
    if (this.failsafe) return "CONTROLLER DISCONNECTED";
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

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (!paused) this.waitRelease = true;
  }

  setMenuCaptured(captured: boolean): void {
    this.menuCaptured = captured;
    if (!captured) this.menuSticks = true;
    this.keyboard.releaseMenuHolds();
    if (!captured) this.waitRelease = true;
  }

  /** Weather menus use the D-pad so a held flight stick cannot walk the focus. */
  setMenuSticks(enabled: boolean): void {
    this.menuSticks = enabled;
  }

  isPaused(): boolean {
    return this.paused;
  }

  isMenuCaptured(): boolean {
    return this.menuCaptured;
  }

  /** Poll once per rendered frame. Safe while physics is paused. */
  pollMenu(nowMs = this.now()): {
    openWeather: boolean;
    disconnected: boolean;
    moveX: number;
    moveY: number;
    select: boolean;
    cancel: boolean;
    reset: boolean;
    tabPrev: boolean;
    tabNext: boolean;
    buttonsHeld: boolean;
  } {
    const pad = this.readPad();
    if (pad.connected) this.seenPad = true;
    const keys = this.menuCaptured ? this.keyboard.consumeMenuEdges() : {
      up: false, down: false, left: false, right: false, select: false, cancel: false, reset: false, tabPrev: false, tabNext: false,
    };
    const resolved = resolveInputConfig(this.settings, pad, this.store);
    const selectButton = resolved.buttons.arm;
    const cancelButton = resolved.buttons.reset;
    const resetButton = resolved.buttons.debug;
    const optionsButton = 9;
    const options = pad.buttons[optionsButton] === true;
    const optionsEdge = options && !this.prevOptions;
    this.prevOptions = options;
    const weatherKey = this.keyboard.consumeWeatherEdge();
    const edge = (index: number): boolean => pad.buttons[index] === true && this.prevMenuButtons[index] !== true;
    const selectEdge = edge(selectButton);
    const cancelEdge = edge(cancelButton);
    const resetEdge = edge(resetButton);
    const tabPrevEdge = edge(4);
    const tabNextEdge = edge(5);
    this.prevMenuButtons = pad.buttons.slice();
    let moveX = keys.right ? 1 : keys.left ? -1 : 0;
    let moveY = keys.down ? 1 : keys.up ? -1 : 0;
    const stickX = this.menuSticks ? (pad.axes[resolved.axes.yaw] ?? 0) : 0;
    const stickY = this.menuSticks ? (pad.axes[resolved.axes.throttle] ?? 0) : 0;
    const dpadX = (pad.buttons[15] ? 1 : 0) + (pad.buttons[14] ? -1 : 0);
    const dpadY = (pad.buttons[13] ? 1 : 0) + (pad.buttons[12] ? -1 : 0);
    const axisX = Math.abs(stickX) > 0.5 ? Math.sign(stickX) : dpadX;
    const axisY = Math.abs(stickY) > 0.5 ? Math.sign(stickY) : dpadY;
    if (this.menuCaptured && (axisX !== 0 || axisY !== 0)) {
      if (axisX !== this.menuHoldDir.x || axisY !== this.menuHoldDir.y) {
        moveX = axisX;
        moveY = axisY;
        this.menuHoldDir = { x: axisX, y: axisY };
        this.menuRepeatAt = nowMs + 400;
      } else if (nowMs >= this.menuRepeatAt) {
        moveX = axisX;
        moveY = axisY;
        this.menuRepeatAt = nowMs + 120;
      }
    } else if (axisX === 0 && axisY === 0) {
      this.menuHoldDir = { x: 0, y: 0 };
    }
    const buttonsHeld = pad.buttons.some(Boolean) || this.keyboard.anyButtonHeld();
    if (this.waitRelease && !buttonsHeld) this.waitRelease = false;
    return {
      openWeather: optionsEdge || weatherKey,
      disconnected: this.seenPad && !pad.connected,
      moveX,
      moveY,
      select: keys.select || (this.menuCaptured && selectEdge),
      cancel: keys.cancel || (this.menuCaptured && cancelEdge),
      reset: keys.reset || (this.menuCaptured && resetEdge),
      tabPrev: keys.tabPrev || (this.menuCaptured && tabPrevEdge),
      tabNext: keys.tabNext || (this.menuCaptured && tabNextEdge),
      buttonsHeld,
    };
  }

  sample(dt = PHYSICS_DT): PilotCommand {
    // A long frame is not a lost link. Keyboard flight has no link to lose, and a
    // pad that is still listed stays armed. Loss is handled below from a real
    // disconnect event or the pad staying absent past the grace period.

    let pad = this.readPad();
    if (this.armed && this.failsafeStage === 1 && pad.connected && isReconnectPad(pad)) {
      const same =
        this.latchedPad !== null && pad.id === this.latchedPad.id && pad.index === this.latchedPad.index;
      if (!same) {
        this.latchedPad = { index: pad.index, id: pad.id };
        this.watch.rebind(pad.id, pad.index);
        this.lockedShape = { axes: pad.axes.length, buttons: pad.buttons.length, mapping: pad.mapping };
        this.reseedArmEdge = true;
        this.beginArmGate();
      }
    }
    this.lastPadPresent = pad.connected;
    if (this.armed && pad.connected && pad.id && this.latchedPad === null) {
      this.latchedPad = { index: pad.index, id: pad.id };
      this.watch.latch(pad.id, pad.index);
      this.lockedShape = { axes: pad.axes.length, buttons: pad.buttons.length, mapping: pad.mapping };
    }
    const presence = this.watch.observe(pad, this.now());
    this.timestampWarning = presence.timestampWarning;
    this.notePadConnection(pad);
    setMappingLocked(this.armed && !(this.failsafeStage === 1 && this.needsBind()));
    const savedBinding = Boolean(this.store && pad.id && loadPadBindings(this.store, pad.id, pad));
    observeRestProof(pad, this.now(), savedBinding);

    if (this.paused || this.menuCaptured) {
      if (this.armed && presence.lost) this.lostWhilePaused = true;
      this.prevButtons = pad.buttons;
      this.keyboard.sample();
      return {
        throttle: this.lastCommand?.throttle ?? 0,
        roll: 0,
        pitch: 0,
        yaw: 0,
        armToggle: false,
        reset: false,
        cameraToggle: false,
        debugToggle: false,
        modeToggle: false,
        hudToggle: false,
        rthPressed: false,
        rthHeldS: 0,
        rthDown: false,
      };
    }

    if (this.waitRelease) {
      const held = pad.buttons.some(Boolean) || this.keyboard.anyButtonHeld();
      this.prevButtons = pad.buttons;
      this.keyboard.sample();
      if (held) {
        return {
          throttle: this.lastCommand?.throttle ?? 0,
          roll: 0,
          pitch: 0,
          yaw: 0,
          armToggle: false,
          reset: false,
          cameraToggle: false,
          debugToggle: false,
          modeToggle: false,
          hudToggle: false,
          rthPressed: false,
          rthHeldS: 0,
          rthDown: false,
        };
      }
      this.waitRelease = false;
    }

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
      (presence.justLost || shapeLoss || this.eventLossStartMs !== null || (this.lostWhilePaused && presence.lost)) &&
      this.failsafeStage === 0
    ) {
      this.lostWhilePaused = false;
      this.failsafeStage = 1;
      this.switchedFromManual = this.flightMode === "acro" || this.flightMode === "manual";
      this.lossStartedMs = this.eventLossStartMs ?? this.lastPresentMs ?? this.now();
      if (this.latchedPad) dropConfirmedLayout(this.latchedPad.id, this.latchedPad.index);
      this.requireRearm = true;
      this.beginArmGate();
    } else if (!presence.lost) {
      this.lostWhilePaused = false;
    }

    if (this.failsafeStage === 1) {
      const wallElapsedS =
        this.lossStartedMs === null ? 0 : Math.max(0, (this.now() - this.lossStartedMs) / 1000);
      const samePadBack =
        !presence.lost &&
        pad.connected &&
        this.latchedPad !== null &&
        pad.id === this.latchedPad.id &&
        pad.index === this.latchedPad.index &&
        (!shapeLoss || isReconnectPad(pad)) &&
        (!this.needsBind() || pad.mapping === "standard");
      // Wall-clock grace: a stalled frame that resumes after the grace disarms
      // before any physics step, even if the pad is already back.
      if (samePadBack) {
        this.failsafeStage = 0;
        this.lossStartedMs = null;
        this.eventLossStartMs = null;
        this.requireRearm = false;
        this.failsafe = false;
        this.latchThrottleGate();
        this.switchedFromManual = false;
      } else if (wallElapsedS >= 0) {
        // Pad loss no longer disarms. The aircraft stays armed and the sim
        // failsafe treats the missing pad as RC signal loss after 3.5 s.
        this.failsafe = true;
        this.failsafeStage = 1;
      }
      if (this.failsafeStage === 1 && this.keyboard.takeReset()) {
        this.resetFlightState();
        this.latchedEvents.reset = true;
      }
    }

    if (this.failsafeStage === 1 && this.needsBind()) setMappingLocked(false);
    this.syncBindings(pad);
    if (this.armed && !this.needsBind() && pad.connected) {
      this.lockedBindings = cloneBindings(this.bindings);
      this.lockedShape = { axes: pad.axes.length, buttons: pad.buttons.length, mapping: pad.mapping };
    } else if (this.armed && this.lockedBindings && this.failsafeStage !== 1) {
      this.bindings = cloneBindings(this.lockedBindings);
    }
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
      const manual = this.flightMode === "acro" || this.flightMode === "manual";
      const mode = this.centredHover ? "center-hover" : this.settings.throttleMode;
      const hover = manual ? this.manualHoverThrottle : 0.5;
      throttle = throttleFromAxis(throttleAxis, mode, hover);
      this.incrementalThrottle = throttle;
    }

    const armToggle = this.consumeArmEdge(pad, resolved.buttons.arm, keys.armPressed);
    const reset = this.buttonEdge(pad, resolved.buttons.reset) || keys.resetPressed;
    const cameraToggle = this.buttonEdge(pad, resolved.buttons.camera) || keys.cameraPressed;
    const debugToggle = this.buttonEdge(pad, resolved.buttons.debug) || keys.debugPressed;
    const rthDown = (pad.connected && pad.buttons[resolved.buttons.rth] === true) || keys.rthHeld;
    const rthPressed = this.buttonEdge(pad, resolved.buttons.rth) || keys.rthPressed;
    if (rthDown) {
      if (this.rthDownSinceMs === null) this.rthDownSinceMs = this.now();
      this.rthHeldS = Math.max(0, (this.now() - this.rthDownSinceMs) / 1000);
    } else {
      this.rthDownSinceMs = null;
      this.rthHeldS = 0;
    }
    this.rthPressed = rthPressed;
    // DualShock 4 L1 cycles flight mode. Keyboard M does the same.
    const modeToggle = this.buttonEdge(pad, 4) || keys.modePressed;
    const hudToggle = keys.hudPressed;
    // DualShock 4 D-pad up/down and keyboard [ ] adjust camera tilt while flying.
    const tiltDeltaDeg =
      keys.tiltDeltaDeg + (this.buttonEdge(pad, 12) ? 1 : 0) + (this.buttonEdge(pad, 13) ? -1 : 0);
    this.prevButtons = pad.buttons;

    const stickThrottle = throttle;
    if (this.throttleGate || this.throttleBlendS > 0) {
      const manual = this.flightMode === "acro" || this.flightMode === "manual";
      const hover = manual ? this.manualHoverThrottle : 0.5;
      const stick = processedAxes.throttle;
      const centred = manual ? Math.abs(throttle - hover) <= 0.1 : Math.abs(stick) <= 0.1;
      if (this.throttleGate) {
        this.throttleCentreS = centred ? this.throttleCentreS + Math.max(0, dt) : 0;
        throttle = hover;
        if (this.throttleCentreS >= 0.15) {
          this.throttleGate = false;
          this.throttleBlendS = 0.25;
        }
      }
      if (!this.throttleGate && this.throttleBlendS > 0) {
        const t = 1 - this.throttleBlendS / 0.25;
        throttle = hover + (stickThrottle - hover) * Math.min(1, Math.max(0, t));
        this.throttleBlendS = Math.max(0, this.throttleBlendS - Math.max(0, dt));
      }
    }
    if (this.failsafe && this.failsafeStage === 1) {
      throttle = this.flightMode === "acro" || this.flightMode === "manual" ? this.manualHoverThrottle : 0.5;
      roll = 0;
      pitch = 0;
      yaw = 0;
    }

    if (this.armBlockReason === "BIND AXES" && !resolved.needsBind) this.armBlockReason = null;
    if (this.armBlockReason === "THROTTLE" && stickThrottle <= ARM_THROTTLE_MAX) this.armBlockReason = null;

    if (armToggle && this.failsafeStage !== 1) {
      this.tryArm(pad, stickThrottle, source, resolved.needsBind, presence.lost);
    }
    if (reset) {
      this.resetFlightState();
      this.latchedEvents.reset = true;
    }
    if (cameraToggle) this.latchedEvents.cameraToggle = true;
    if (debugToggle) this.latchedEvents.debugToggle = true;
    if (modeToggle) this.latchedEvents.modeToggle = true;
    if (hudToggle) this.latchedEvents.hudToggle = true;
    if (tiltDeltaDeg) this.latchedEvents.tiltDeltaDeg += tiltDeltaDeg;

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
      modeToggle,
      hudToggle,
      rthPressed,
      rthHeldS: this.rthHeldS,
      rthDown,
    };
    if (this.failsafeStage === 1) return this.holdHoverCommand(pad);
    this.lastCommand = command;
    return command;
  }

  getRthHeldS(): number {
    return this.rthHeldS;
  }

  consumeRthPress(): boolean {
    const pressed = this.rthPressed;
    this.rthPressed = false;
    return pressed;
  }

  peekPad(): RawGamepadSnapshot {
    return this.readPad();
  }

  consumeLatchedEvents(): { reset: boolean; cameraToggle: boolean; debugToggle: boolean; modeToggle: boolean; hudToggle: boolean; tiltDeltaDeg: number } {
    const events = { ...this.latchedEvents };
    this.latchedEvents = { reset: false, cameraToggle: false, debugToggle: false, modeToggle: false, hudToggle: false, tiltDeltaDeg: 0 };
    return events;
  }

  forceArm(): void {
    this.armed = true;
    this.failsafe = false;
    this.failsafeStage = 0;
  }

  forceFailsafe(): void {
    this.failsafe = true;
    this.armed = false;
  }

  clearFailsafe(): void {
    this.failsafe = false;
    this.failsafeStage = 0;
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
      this.armBlockReason = "CONTROLLER DISCONNECTED";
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

  private holdHoverCommand(pad: RawGamepadSnapshot): PilotCommand {
    const hover = this.flightMode === "acro" || this.flightMode === "manual" ? this.manualHoverThrottle : 0.5;
    this.lastProcessed = {
      throttle: hover,
      yaw: 0,
      pitch: 0,
      roll: 0,
      armed: this.armed,
      raw: pad,
      processedAxes: { throttle: 0, yaw: 0, pitch: 0, roll: 0 },
      keyboardActive: false,
      source: "gamepad",
    };
    const command = {
      throttle: hover,
      roll: 0,
      pitch: 0,
      yaw: 0,
      armToggle: false,
      reset: false,
      cameraToggle: false,
      debugToggle: false,
      modeToggle: false,
      hudToggle: false,
      rthPressed: false,
      rthHeldS: 0,
      rthDown: false,
    };
    this.lastCommand = command;
    return command;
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
