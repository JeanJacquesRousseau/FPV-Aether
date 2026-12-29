import { cloneState, type FlightInputs, type FlightModel, type RigidBodyState, type CollisionWorld } from "../physics/types";
import { lerpVec3, slerp } from "../physics/math";

export const PHYSICS_HZ = 500;
export const PHYSICS_DT = 1 / PHYSICS_HZ;
const MAX_STEPS_PER_FRAME = 20;

export interface SimLoopStats {
  stepsLastSecond: number;
  physicsHz: number;
  alpha: number;
}

/**
 * Fixed-timestep accumulator. Rendering reads an interpolated pose;
 * physics always advances in PHYSICS_DT slices.
 */
export class SimulationLoop {
  private accumulator = 0;
  private previous: RigidBodyState;
  private current: RigidBodyState;
  private stepsInWindow = 0;
  private windowTime = 0;
  private stepsLastSecond = 0;
  private lastAlpha = 0;

  constructor(
    private readonly model: FlightModel,
    private readonly world: CollisionWorld,
  ) {
    this.current = model.getState();
    this.previous = cloneState(this.current);
  }

  /** Call after the model is reset or swapped so interpolation does not blend across a teleport. */
  syncFromModel(): void {
    this.current = this.model.getState();
    this.previous = cloneState(this.current);
    this.accumulator = 0;
    this.lastAlpha = 0;
  }

  /**
   * Advance simulation by a render-frame duration.
   * `sampleInputs` is called once per physics step so held inputs stay aligned with the fixed dt.
   * frameDt may come from the wall clock; the physics step itself must not.
   */
  advance(frameDt: number, sampleInputs: () => FlightInputs): number {
    const dt = Math.min(Math.max(frameDt, 0), 0.1);
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= PHYSICS_DT && steps < MAX_STEPS_PER_FRAME) {
      this.previous = cloneState(this.current);
      this.model.step(sampleInputs(), PHYSICS_DT, this.world);
      this.current = this.model.getState();
      this.accumulator -= PHYSICS_DT;
      steps += 1;
    }
    if (steps === MAX_STEPS_PER_FRAME) {
      this.accumulator = 0;
    }
    this.stepsInWindow += steps;
    this.windowTime += dt;
    if (this.windowTime >= 1) {
      this.stepsLastSecond = this.stepsInWindow;
      this.stepsInWindow = 0;
      this.windowTime = 0;
    }
    this.lastAlpha = this.accumulator / PHYSICS_DT;
    return steps;
  }

  getInterpolatedState(): RigidBodyState {
    const t = this.lastAlpha;
    const a = this.previous;
    const b = this.current;
    return {
      position: lerpVec3(a.position, b.position, t),
      velocity: lerpVec3(a.velocity, b.velocity, t),
      orientation: slerp(a.orientation, b.orientation, t),
      angularVelocity: lerpVec3(a.angularVelocity, b.angularVelocity, t),
      armed: b.armed,
      throttle: b.throttle,
      time: b.time,
      onGround: b.onGround,
    };
  }

  getCurrentState(): RigidBodyState {
    return cloneState(this.current);
  }

  getStats(): SimLoopStats {
    return {
      stepsLastSecond: this.stepsLastSecond,
      physicsHz: PHYSICS_HZ,
      alpha: this.lastAlpha,
    };
  }
}
