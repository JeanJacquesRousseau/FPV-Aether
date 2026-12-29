import type { AircraftDefinition } from "../data/aircraftCatalog";

export interface FlightModeOption {
  id: string;
  label: string;
}

const LABELS: Record<string, string> = {
  acro: "Acro",
  angle: "Angle",
  horizon: "Horizon",
  cine: "Cine",
  normal: "Normal",
  sport: "Sport",
};

export function flightModeLabel(mode: string, firmware: string): string {
  if (firmware === "dji" && mode === "acro") return "Manual";
  return LABELS[mode] ?? mode;
}

export function selectableFlightModes(aircraft: AircraftDefinition): FlightModeOption[] {
  return aircraft.physics.control.modes.map((item) => ({
    id: item.mode,
    label: flightModeLabel(item.mode, aircraft.physics.control.firmware),
  }));
}

export function nextFlightMode(current: string, modes: FlightModeOption[]): string {
  if (modes.length === 0) return current;
  const index = modes.findIndex((item) => item.id === current);
  const next = modes[(index + 1) % modes.length];
  return next?.id ?? modes[0]!.id;
}
