import { cloneState, copyState, emptyState, type FlightInputs, type FlightModel, type RigidBodyState, type CollisionWorld } from "../physics/types";
import { slerp } from "../physics/math";

/** Acceptance criterion P-INT-01: default physics step is 1 ms. */
export const DEFAULT_PHYSICS_HZ = 1000;
export const PHYSICS_HZ = DEFAULT_PHYSICS_HZ;
export const PHYSICS_DT = 1 / PHYSICS_HZ;
/** Acceptance criterion P-INT-06: cap physics substeps after a stall. */
export const DEFAULT_MAX_STEPS_PER_FRAME = 50;
export const MAX_SUBSTEPS = DEFAULT_MAX_STEPS_PER_FRAME;

export interface SimLoopStats {
  stepsLastSecond: number;
  physicsHz: number;
  alpha: number;
  droppedTimeS: number;
  droppedTimeTotalS: number;
}

export interface SimulationLoopOptions {
  /** Physics rate in Hz. Defaults to 1000 (1 ms step). */
  physicsHz?: number;
  /** Maximum fixed steps advanced in one render frame. Defaults to 50. */
  maxStepsPerFrame?: number;
  /** Optional post-step hook, used to clamp motion at unloaded chunk boundaries. */
  afterStep?: (state: RigidBodyState, previous: RigidBodyState) => RigidBodyState;
}

/**
 * Fixed-timestep accumulator. Rendering reads an interpolated pose;
 * physics always advances in fixed dt slices.
 */
export class SimulationLoop {
  readonly physicsHz: number;
  readonly physicsDt: number;
  readonly maxStepsPerFrame: number;
  private accumulator = 0;
  private previous: RigidBodyState;
  private current: RigidBodyState;
  private stepsInWindow = 0;
  private windowTime = 0;
  private stepsLastSecond = 0;
  private lastAlpha = 0;
  private readonly interpolated = emptyState();
  private droppedTimeS = 0;
  private droppedTimeTotalS = 0;
  private readonly afterStep?: (state: RigidBodyState, previous: RigidBodyState) => RigidBodyState;

  constructor(
    private readonly model: FlightModel,
    private readonly world: CollisionWorld,
    options: SimulationLoopOptions = {},
  ) {
    this.afterStep = options.afterStep;
    const hz = options.physicsHz ?? PHYSICS_HZ;
    if (!Number.isFinite(hz) || hz <= 0) {
      throw new Error(`physicsHz must be a positive number, got ${String(hz)}`);
    }
    const maxSteps = options.maxStepsPerFrame ?? DEFAULT_MAX_STEPS_PER_FRAME;
    if (!Number.isFinite(maxSteps) || maxSteps < 1) {
      throw new Error(`maxStepsPerFrame must be >= 1, got ${String(maxSteps)}`);
    }
    this.physicsHz = hz;
    this.physicsDt = 1 / hz;
    this.maxStepsPerFrame = Math.floor(maxSteps);
    this.current = model.getState();
    this.previous = cloneState(this.current);
    copyState(this.interpolated, this.current);
  }

  /** Call after the model is reset or swapped so interpolation does not blend across a teleport. */
  syncFromModel(): void {
    this.current = this.model.getState();
    copyState(this.previous, this.current);
    this.accumulator = 0;
    this.lastAlpha = 0;
    this.droppedTimeS = 0;
  }

  /**
   * Advance simulation by a render-frame duration.
   * `sampleInputs` is called once per physics step so held inputs stay aligned with the fixed dt.
   * frameDt may come from the wall clock; the physics step itself must not.
   */
  advance(frameDt: number, sampleInputs: () => FlightInputs): number {
    const dt = Math.max(frameDt, 0);
    this.accumulator += dt;
    this.droppedTimeS = 0;
    let steps = 0;
    while (this.accumulator >= this.physicsDt && steps < this.maxStepsPerFrame) {
      copyState(this.previous, this.current);
      this.model.step(sampleInputs(), this.physicsDt, this.world);
      copyState(this.current, this.model.getState());
      if (this.afterStep) {
        const adjusted = this.afterStep(this.current, this.previous);
        if (adjusted !== this.current) copyState(this.current, adjusted);
        const override = this.model as FlightModel & { overrideState?: (state: RigidBodyState) => void };
        override.overrideState?.(this.current);
      }
      this.accumulator -= this.physicsDt;
      steps += 1;
    }
    if (this.accumulator >= this.physicsDt) {
      this.droppedTimeS = this.accumulator;
      this.droppedTimeTotalS += this.accumulator;
      this.accumulator = 0;
    }
    this.stepsInWindow += steps;
    this.windowTime += dt;
    if (this.windowTime >= 1) {
      this.stepsLastSecond = this.stepsInWindow;
      this.stepsInWindow = 0;
      this.windowTime = 0;
    }
    this.lastAlpha = this.physicsDt > 0 ? this.accumulator / this.physicsDt : 0;
    return steps;
  }

  getInterpolatedState(): RigidBodyState {
    return cloneState(this.interpolatedPose());
  }

  /** Reused pose for the render loop. The returned object is overwritten on the next call. */
  interpolatedPose(): RigidBodyState {
    const t = this.lastAlpha;
    const a = this.previous;
    const b = this.current;
    const out = this.interpolated;
    out.position.x = a.position.x + (b.position.x - a.position.x) * t;
    out.position.y = a.position.y + (b.position.y - a.position.y) * t;
    out.position.z = a.position.z + (b.position.z - a.position.z) * t;
    out.velocity.x = a.velocity.x + (b.velocity.x - a.velocity.x) * t;
    out.velocity.y = a.velocity.y + (b.velocity.y - a.velocity.y) * t;
    out.velocity.z = a.velocity.z + (b.velocity.z - a.velocity.z) * t;
    const q = slerp(a.orientation, b.orientation, t);
    out.orientation.w = q.w;
    out.orientation.x = q.x;
    out.orientation.y = q.y;
    out.orientation.z = q.z;
    out.angularVelocity.x = a.angularVelocity.x + (b.angularVelocity.x - a.angularVelocity.x) * t;
    out.angularVelocity.y = a.angularVelocity.y + (b.angularVelocity.y - a.angularVelocity.y) * t;
    out.angularVelocity.z = a.angularVelocity.z + (b.angularVelocity.z - a.angularVelocity.z) * t;
    out.armed = b.armed;
    out.throttle = b.throttle;
    out.time = b.time;
    out.onGround = b.onGround;
    return out;
  }

  getCurrentState(): RigidBodyState {
    return cloneState(this.current);
  }

  getStats(): SimLoopStats {
    return {
      stepsLastSecond: this.stepsLastSecond,
      physicsHz: this.physicsHz,
      alpha: this.lastAlpha,
      droppedTimeS: this.droppedTimeS,
      droppedTimeTotalS: this.droppedTimeTotalS,
    };
  }
}
