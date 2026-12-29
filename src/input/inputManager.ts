import { PHYSICS_DT } from "../sim/loop";
import { CalibrationSession } from "./calibration";
import { readPreferredGamepad } from "./gamepad";
import { KeyboardInput } from "./keyboard";
import { DS4_MODE2_AXES, processAxis, stepIncrementalThrottle, throttleFromAxis } from "./mapping";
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

  constructor(settings: InputSettings, target: Window = window) {
    this.settings = settings;
    this.keyboard = new KeyboardInput(target);
  }

  setSettings(settings: InputSettings): void {
    this.settings = settings;
  }

  getSettings(): InputSettings {
    return this.settings;
  }

  isArmed(): boolean {
    return this.armed;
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

  /** Sample once per physics step. dt defaults to the fixed physics step. */
  sample(dt = PHYSICS_DT): PilotCommand {
    const pad = readPreferredGamepad();
    this.calibration.observeRange(pad);
    const keys = this.keyboard.sample();

    const processedAxes = {
      throttle: 0,
      yaw: 0,
      pitch: 0,
      roll: 0,
    };
    if (pad.connected) {
      for (const name of AXIS_NAMES) {
        const raw = pad.axes[DS4_MODE2_AXES[name]] ?? 0;
        processedAxes[name] = processAxis(raw, this.settings.calibration[name], this.settings.axes[name]);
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

    const armToggle = this.buttonEdge(pad, this.settings.buttons.arm) || keys.armPressed;
    const reset = this.buttonEdge(pad, this.settings.buttons.reset) || keys.resetPressed;
    const cameraToggle = this.buttonEdge(pad, this.settings.buttons.camera) || keys.cameraPressed;
    const debugToggle = this.buttonEdge(pad, this.settings.buttons.debug) || keys.debugPressed;
    this.prevButtons = pad.buttons;

    if (armToggle) this.armed = !this.armed;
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
    return readPreferredGamepad();
  }

  /** UI events latched across the physics steps of one frame. */
  consumeLatchedEvents(): { reset: boolean; cameraToggle: boolean; debugToggle: boolean } {
    const events = { ...this.latched };
    this.latched = { reset: false, cameraToggle: false, debugToggle: false };
    return events;
  }

  private buttonEdge(pad: RawGamepadSnapshot, index: number): boolean {
    const pressed = pad.buttons[index] === true;
    const was = this.prevButtons[index] === true;
    return pressed && !was;
  }
}
