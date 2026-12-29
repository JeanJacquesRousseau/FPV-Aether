import type { AircraftDefinition } from "../data/aircraftCatalog";
import { DETAILED_FLIGHT_MODEL_ID, PLACEHOLDER_FLIGHT_MODEL_ID } from "../data/aircraftCatalog";
import { AetherPhysicsV1Model } from "./aetherPhysicsV1";
import { PlaceholderQuadModel } from "./placeholderQuad";
import type { FlightModel } from "./types";

export type FlightModelFactory = () => FlightModel;

const factories = new Map<string, FlightModelFactory>();

export function registerFlightModel(id: string, factory: FlightModelFactory): void {
  factories.set(id, factory);
}

export function createFlightModel(aircraft: AircraftDefinition, overrideId?: string | null): FlightModel {
  const id = overrideId && factories.has(overrideId) ? overrideId : aircraft.flightModelId;
  const factory = factories.get(id);
  if (!factory) {
    throw new Error(`No flight model registered for id "${id}"`);
  }
  return factory();
}

export function listFlightModelIds(): string[] {
  return [...factories.keys()];
}

registerFlightModel(PLACEHOLDER_FLIGHT_MODEL_ID, () => new PlaceholderQuadModel());
registerFlightModel(DETAILED_FLIGHT_MODEL_ID, () => new AetherPhysicsV1Model());
