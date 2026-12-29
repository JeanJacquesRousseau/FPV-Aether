import { PHYSICS_DT } from "../sim/loop";
import {
  cloneBindings,
  defaultBindingsForPad,
  readBoundAxis,
  resolvePadBindings,
  savePadBindings,
  type GamepadBindings,
} from "./bindings";
import { CalibrationSession } from "./calibration";
import { readPreferredGamepad } from "./gamepad";
import { GamepadWatch } from "./gamepadWatch";
import { KeyboardInput } from "./keyboard";
import { processAxis, stepIncrementalThrottle, throttleFromAxis } from "./mapping";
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

export const REARM_THROTTLE_MAX = 0.05;

export interface InputManagerOptions {
  store?: KeyValueStore | null;
  readPad?: () => RawGamepadSnapshot;
  now?: () => number;
}

/**
 * Combines DualShock 4 (mode 2) and keyboard fallback.
 * Gamepad wins while a pad is connected and the sticks are outside the deadzone,
 * or whenever the keyboard is idle.
 */
export class InputManager {
  readonly keyboard: KeyboardInput;
  readonly calibration = new CalibrationSession();
  private settings: InputSettings;
  private incrementalThrottle = 0;
  private armed = false;
  private prevButtons: boolean[] = [];
  private lastProcessed: ProcessedInput | null = null;
  private latched = { reset: false, cameraToggle: false, debugToggle: false };
  private readonly store: KeyValueStore | null;
  private readonly readPad: () => RawGamepadSnapshot;
  private activePadId = "";
  private bindings: GamepadBindings = defaultBindingsForPad({ id: "", mapping: "standard", axes: [0, 0, 0, 0] });
  private readonly watch = new GamepadWatch();
  private readonly now: () => number;
  private failsafe = false;
  private requireRearm = false;

  constructor(settings: InputSettings, target: Window = window, options: InputManagerOptions = {}) {
    this.settings = settings;
    this.keyboard = new KeyboardInput(target);
    this.store = options.store ?? (typeof localStorage === "undefined" ? null : localStorage);
    this.readPad = options.readPad ?? readPreferredGamepad;
    this.now = options.now ?? (() => (typeof performance === "undefined" ? Date.now() : performance.now()));
    target.addEventListener("gamepadconnected", (event) => {
      this.watch.noteConnected(event.gamepad.id);
    });
    target.addEventListener("gamepaddisconnected", (event) => {
      this.watch.noteDisconnected(event.gamepad.id);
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

  setArmed(armed: boolean): void {
    this.armed = armed;
    if (!armed && this.settings.throttleMode !== "incremental") {
      // Keep incremental throttle where the pilot left it; other modes read the stick.
    }
  }

  resetFlightState(): void {
    this.armed = false;
    this.incrementalThrottle = 0;
  }

  getLastProcessed(): ProcessedInput | null {
    return this.lastProcessed;
  }

  startBindAxes(): void {
    const pad = this.readPad();
    this.syncBindings(pad);
    this.calibration.startBind(pad, this.bindings);
  }

  /** Sample once per physics step. dt defaults to the fixed physics step. */
  sample(dt = PHYSICS_DT): PilotCommand {
    const pad = this.readPad();
    const presence = this.watch.observe(pad, this.now());
    if (presence.justLost && this.armed) {
      this.enterFailsafe();
    }
    this.syncBindings(pad);
    if (this.calibration.phase === "bind") {
      const finished = this.calibration.observeBind(pad);
      if (finished && pad.id) {
        this.bindings = cloneBindings(this.calibration.bindings);
        this.applyBindingInvert();
        if (this.store) savePadBindings(this.store, pad.id, this.bindings);
      }
    }
    this.calibration.observeRange(pad, this.bindings);
    const keys = this.keyboard.sample();

    const processedAxes = {
      throttle: 0,
      yaw: 0,
      pitch: 0,
      roll: 0,
    };
    if (pad.connected) {
      for (const name of AXIS_NAMES) {
        const raw = readBoundAxis(pad, this.bindings, name);
        processedAxes[name] = processAxis(raw, this.settings.calibration[name], {
          ...this.settings.axes[name],
          invert: this.bindings.invert[name],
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
      roll = keys.roll;
      pitch = keys.pitch;
      yaw = keys.yaw;
      // Keyboard throttle is always incremental so a key tap does not slam the motors.
      const axis = (keys.throttleUp ? 1 : 0) + (keys.throttleDown ? -1 : 0);
      this.incrementalThrottle = stepIncrementalThrottle(this.incrementalThrottle, axis, dt, 0.85);
      keyboardActive = keys.anyFlightKey || keys.throttleUp || keys.throttleDown;
      source = keyboardActive || !pad.connected ? "keyboard" : source;
      throttleAxis = 0;
    }

    let throttle: number;
    if (source === "keyboard" || this.settings.throttleMode === "incremental") {
      if (source !== "keyboard") {
        this.incrementalThrottle = stepIncrementalThrottle(this.incrementalThrottle, throttleAxis, dt);
      }
      throttle = this.incrementalThrottle;
    } else {
      throttle = throttleFromAxis(throttleAxis, this.settings.throttleMode);
      this.incrementalThrottle = throttle;
    }

    const armToggle = this.buttonEdge(pad, this.bindings.buttons.arm) || keys.armPressed;
    const reset = this.buttonEdge(pad, this.bindings.buttons.reset) || keys.resetPressed;
    const cameraToggle = this.buttonEdge(pad, this.bindings.buttons.camera) || keys.cameraPressed;
    const debugToggle = this.buttonEdge(pad, this.bindings.buttons.debug) || keys.debugPressed;
    this.prevButtons = pad.buttons;

    const stickThrottle = throttle;
    if (this.failsafe) {
      throttle = 0;
      this.armed = false;
      this.incrementalThrottle = 0;
    }

    if (armToggle) {
      if (this.requireRearm) {
        if (!presence.lost && pad.connected && stickThrottle <= REARM_THROTTLE_MAX) {
          this.requireRearm = false;
          this.failsafe = false;
          this.armed = true;
        }
      } else {
        this.armed = !this.armed;
      }
    }
    if (reset) {
      this.resetFlightState();
      this.latched.reset = true;
    }
    if (cameraToggle) this.latched.cameraToggle = true;
    if (debugToggle) this.latched.debugToggle = true;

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

    return {
      throttle,
      roll,
      pitch,
      yaw,
      armToggle,
      reset,
      cameraToggle,
      debugToggle,
    };
  }

  peekPad(): RawGamepadSnapshot {
    return this.readPad();
  }

  /** UI events latched across the physics steps of one frame. */
  consumeLatchedEvents(): { reset: boolean; cameraToggle: boolean; debugToggle: boolean } {
    const events = { ...this.latched };
    this.latched = { reset: false, cameraToggle: false, debugToggle: false };
    return events;
  }

  private enterFailsafe(): void {
    this.failsafe = true;
    this.requireRearm = true;
    this.armed = false;
    this.incrementalThrottle = 0;
  }

  persistCurrentBindings(): void {
    if (this.store && this.activePadId) {
      savePadBindings(this.store, this.activePadId, this.bindings);
    }
  }

  private syncBindings(pad: RawGamepadSnapshot): void {
    if (!pad.connected) return;
    if (pad.id === this.activePadId) return;
    this.activePadId = pad.id;
    this.bindings = resolvePadBindings(this.store, pad);
    this.applyBindingInvert();
  }

  private applyBindingInvert(): void {
    for (const name of AXIS_NAMES) {
      this.settings.axes[name].invert = this.bindings.invert[name];
    }
  }

  private buttonEdge(pad: RawGamepadSnapshot, index: number): boolean {
    const pressed = pad.buttons[index] === true;
    const was = this.prevButtons[index] === true;
    return pressed && !was;
  }
}
