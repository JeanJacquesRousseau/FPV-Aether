import { localTimeToUtc, solarPosition } from "./solar";
import type { EnvironmentLocation } from "./types";

/** Sun elevation, degrees, where the flyable day starts and ends. FPV Environment can tune this. */
export const FLYABLE_SUN_ELEVATION_DEG = -4;

const MALECON: EnvironmentLocation = {
  id: "puerto-plata",
  origin: { lat: 19.798, lon: -70.687, elevationM: 0 },
};

const MALECON_ZONE = "America/Santo_Domingo";

export interface DaylightWindow {
  dawnHour: number;
  duskHour: number;
}

function elevationAt(date: string, hour: number): number {
  return solarPosition(MALECON, localTimeToUtc(date, hour, MALECON_ZONE)).elevationDeg;
}

function crossing(date: string, startHour: number, endHour: number, rising: boolean): number {
  let low = startHour;
  let high = endHour;
  for (let i = 0; i < 40; i++) {
    const mid = (low + high) / 2;
    const up = elevationAt(date, mid) >= FLYABLE_SUN_ELEVATION_DEG;
    if (up === rising) high = mid;
    else low = mid;
  }
  return (low + high) / 2;
}

/** Dawn and dusk for a Malecón civil date, as hours from local midnight. */
export function daylightWindow(date: string): DaylightWindow {
  return {
    dawnHour: crossing(date, 0, 12, true),
    duskHour: crossing(date, 12, 23.99, false),
  };
}

export interface ClampedDaylight {
  hour: number;
  held: "dawn" | "dusk" | null;
}

/** Hold a night clock at dawn or dusk. Daylight hours pass through unchanged. */
export function clampToDaylight(date: string, hour: number): ClampedDaylight {
  const window = daylightWindow(date);
  if (hour < window.dawnHour) return { hour: window.dawnHour, held: "dawn" };
  if (hour > window.duskHour) return { hour: window.duskHour, held: "dusk" };
  return { hour, held: null };
}
