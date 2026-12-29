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
  modePressed: boolean;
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
  private modeEdge = false;

  constructor(private readonly target: Window) {
    this.target.addEventListener("keydown", this.onKeyDown);
    this.target.addEventListener("keyup", this.onKeyUp);
  }

  dispose(): void {
    this.target.removeEventListener("keydown", this.onKeyDown);
    this.target.removeEventListener("keyup", this.onKeyUp);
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
      modePressed: this.modeEdge,
      anyFlightKey: [...FLIGHT_KEYS].some((code) => this.down.has(code)),
    };
    this.armEdge = false;
    this.resetEdge = false;
    this.cameraEdge = false;
    this.debugEdge = false;
    this.modeEdge = false;
    return state;
  }

  private held(code: string): boolean {
    return this.down.has(code);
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
    } else if (event.code === "KeyM") {
      this.modeEdge = true;
    }
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.down.delete(event.code);
  };
}
