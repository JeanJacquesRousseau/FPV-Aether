import type { AircraftDefinition } from "../data/aircraftCatalog";
import { GLTF_RENDER_BASIS, type RenderBasis } from "./frames";
import { cloneState, type CollisionWorld, type FlightInputs, type FlightModel, type RigidBodyState, type SpawnPose } from "./types";
import {
  createSpawnState,
  paramsFromAircraft,
  stepPlaceholderQuad,
  type PlaceholderParams,
} from "./placeholderQuadStep";

export class PlaceholderQuadModel implements FlightModel {
  readonly id = "placeholder-quad";
  private aircraft: AircraftDefinition | null = null;
  private params: PlaceholderParams | null = null;
  private state: RigidBodyState | null = null;
  private basis: RenderBasis = GLTF_RENDER_BASIS;

  setRenderBasis(basis: RenderBasis): void {
    this.basis = basis;
  }

  init(aircraft: AircraftDefinition, spawn: SpawnPose): void {
    this.aircraft = aircraft;
    this.params = paramsFromAircraft(aircraft);
    this.state = createSpawnState(
      spawn,
      spawn.position.z + this.params.collisionRadius,
      this.params.collisionRadius,
      this.basis,
    );
  }

  step(inputs: FlightInputs, dt: number, world: CollisionWorld): void {
    if (!this.state || !this.params) {
      throw new Error("PlaceholderQuadModel.step called before init");
    }
    this.state = stepPlaceholderQuad(this.state, inputs, dt, this.params, world);
  }

  getState(): RigidBodyState {
    if (!this.state) {
      throw new Error("PlaceholderQuadModel.getState called before init");
    }
    return cloneState(this.state);
  }

  reset(spawn: SpawnPose): void {
    if (!this.aircraft || !this.params) {
      throw new Error("PlaceholderQuadModel.reset called before init");
    }
    this.state = createSpawnState(
      spawn,
      spawn.position.z + this.params.collisionRadius,
      this.params.collisionRadius,
      this.basis,
    );
  }

  overrideState(state: RigidBodyState): void {
    this.state = cloneState(state);
  }

  getCollisionRadius(): number {
    return this.params?.collisionRadius ?? 0.1;
  }
}
