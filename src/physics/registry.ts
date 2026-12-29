import type { AircraftDefinition } from "../data/aircraftCatalog";
import { DETAILED_FLIGHT_MODEL_ID, PLACEHOLDER_FLIGHT_MODEL_ID } from "../data/aircraftCatalog";
import { PlaceholderQuadModel } from "./placeholderQuad";
import type { FlightModel } from "./types";

export type FlightModelFactory = () => FlightModel;

const factories = new Map<string, FlightModelFactory>();

export function registerFlightModel(id: string, factory: FlightModelFactory): void {
  factories.set(id, factory);
}

export function createFlightModel(aircraft: AircraftDefinition): FlightModel {
  const factory = factories.get(aircraft.flightModelId);
  if (!factory) {
    throw new Error(`No flight model registered for id "${aircraft.flightModelId}"`);
  }
  return factory();
}

export function listFlightModelIds(): string[] {
  return [...factories.keys()];
}

registerFlightModel(PLACEHOLDER_FLIGHT_MODEL_ID, () => new PlaceholderQuadModel());

/**
 * Reserved slot for the detailed model the physics team will deliver.
 * Catalog entries keep `placeholder-quad` until that model lands.
 */
registerFlightModel(DETAILED_FLIGHT_MODEL_ID, () => {
  throw new Error(
    `${DETAILED_FLIGHT_MODEL_ID} is registered for the detailed physics model and is not implemented yet`,
  );
});
