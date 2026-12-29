import type { AircraftDefinition } from "../data/aircraftCatalog";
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

registerFlightModel("placeholder-quad", () => new PlaceholderQuadModel());
