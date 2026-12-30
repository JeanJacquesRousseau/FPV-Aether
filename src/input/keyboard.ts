export interface KeyboardState {
  pitch: number;
  roll: number;
  yaw: number;
  throttleUp: boolean;
  throttleDown: boolean;
  armPressed: boolean;
  resetPressed: boolean;
  cameraPressed: boolean;
  debugPressed: boolean;
  rthPressed: boolean;
  rthHeld: boolean;
  modePressed: boolean;
  hudPressed: boolean;
  weatherPressed: boolean;
  tiltDeltaDeg: number;
  anyFlightKey: boolean;
}

const FLIGHT_KEYS = new Set([
  "KeyW",
  "KeyS",
  "KeyA",
  "KeyD",
  "KeyQ",
  "KeyE",
  "KeyR",
  "KeyF",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

export class KeyboardInput {
  private readonly down = new Set<string>();
  private armEdge = false;
  private resetEdge = false;
  private cameraEdge = false;
  private debugEdge = false;
  private rthEdge = false;
  private modeEdge = false;
  private hudEdge = false;
  private weatherEdge = false;
  private tiltEdge = 0;
  private menuHeld = new Set<string>();

  constructor(private readonly target: Window) {
    this.target.addEventListener("keydown", this.onKeyDown);
    this.target.addEventListener("keyup", this.onKeyUp);
  }

  dispose(): void {
    this.target.removeEventListener("keydown", this.onKeyDown);
    this.target.removeEventListener("keyup", this.onKeyUp);
  }

  takeReset(): boolean {
    const pressed = this.resetEdge;
    this.resetEdge = false;
    return pressed;
  }

  sample(): KeyboardState {
    const pitch = (this.held("KeyW") || this.held("ArrowUp") ? 1 : 0) + (this.held("KeyS") || this.held("ArrowDown") ? -1 : 0);
    // Canonical frame: W / ArrowUp = stick forward = pitch +1 = nose down.
    const roll = (this.held("KeyD") || this.held("ArrowRight") ? 1 : 0) + (this.held("KeyA") || this.held("ArrowLeft") ? -1 : 0);
    const yaw = (this.held("KeyE") ? 1 : 0) + (this.held("KeyQ") ? -1 : 0);
    const state: KeyboardState = {
      pitch,
      roll,
      yaw,
      throttleUp: this.held("KeyR"),
      throttleDown: this.held("KeyF"),
      armPressed: this.armEdge,
      resetPressed: this.resetEdge,
      cameraPressed: this.cameraEdge,
      debugPressed: this.debugEdge,
      rthPressed: this.rthEdge,
      rthHeld: this.held("KeyG"),
      modePressed: this.modeEdge,
      hudPressed: this.hudEdge,
      weatherPressed: this.weatherEdge,
      tiltDeltaDeg: this.tiltEdge,
      anyFlightKey: [...FLIGHT_KEYS].some((code) => this.down.has(code)),
    };
    this.armEdge = false;
    this.resetEdge = false;
    this.cameraEdge = false;
    this.debugEdge = false;
    this.rthEdge = false;
    this.modeEdge = false;
    this.hudEdge = false;
    this.weatherEdge = false;
    this.tiltEdge = 0;
    return state;
  }

  held(code: string): boolean {
    return this.down.has(code);
  }

  consumeWeatherEdge(): boolean {
    const pressed = this.weatherEdge;
    this.weatherEdge = false;
    return pressed;
  }

  consumeMenuEdges(): { up: boolean; down: boolean; left: boolean; right: boolean; select: boolean; cancel: boolean; reset: boolean; tabPrev: boolean; tabNext: boolean } {
    const edges = {
      up: this.takeMenu("ArrowUp") || this.takeMenu("KeyW"),
      down: this.takeMenu("ArrowDown") || this.takeMenu("KeyS"),
      left: this.takeMenu("ArrowLeft") || this.takeMenu("KeyA"),
      right: this.takeMenu("ArrowRight") || this.takeMenu("KeyD"),
      select: this.takeMenu("Enter") || this.takeMenu("Space"),
      cancel: this.takeMenu("Escape"),
      reset: this.takeMenu("KeyR"),
      tabPrev: this.takeMenu("KeyQ"),
      tabNext: this.takeMenu("KeyE"),
    };
    return edges;
  }

  anyButtonHeld(): boolean {
    return this.down.size > 0;
  }

  private takeMenu(code: string): boolean {
    if (!this.down.has(code) || this.menuHeld.has(code)) return false;
    this.menuHeld.add(code);
    return true;
  }

  releaseMenuHolds(): void {
    this.menuHeld.clear();
    for (const code of this.down) this.menuHeld.add(code);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat) {
      this.down.add(event.code);
      return;
    }
    this.down.add(event.code);
    if (event.code === "Space") {
      event.preventDefault();
      this.armEdge = true;
    } else if (event.code === "Backspace") {
      event.preventDefault();
      this.resetEdge = true;
    } else if (event.code === "KeyC") {
      this.cameraEdge = true;
    } else if (event.code === "Backquote") {
      this.debugEdge = true;
    } else if (event.code === "KeyG") {
      this.rthEdge = true;
    } else if (event.code === "KeyM") {
      this.modeEdge = true;
    } else if (event.code === "KeyH") {
      this.hudEdge = true;
    } else if (event.code === "KeyP") {
      this.weatherEdge = true;
    } else if (event.code === "BracketRight" || event.code === "Equal") {
      this.tiltEdge += 1;
    } else if (event.code === "BracketLeft" || event.code === "Minus") {
      this.tiltEdge -= 1;
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.down.delete(event.code);
    this.menuHeld.delete(event.code);
  };
}
