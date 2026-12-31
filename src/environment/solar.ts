import { ENVIRONMENT_LOCATIONS } from "./maps";
import type { EnvironmentLocation, Vec3 } from "./types";

const D = Math.PI / 180;
const sin = (d: number): number => Math.sin(d * D);
const cos = (d: number): number => Math.cos(d * D);

export interface SolarPosition {
  /** Geometric elevation above the horizon, degrees; no atmospheric refraction. */
  elevationDeg: number;
  /** Apparent elevation including NOAA atmospheric refraction, degrees. Use for rendering. */
  apparentElevationDeg: number;
  /** Degrees clockwise from true north. */
  azimuthDeg: number;
  /** Unit vector from the observer toward the sun, local NED. */
  directionNed: Vec3;
}

/** NOAA approximate solar position. The UTC instant is supplied by the caller; no clock is read. */
export function solarPosition(location: EnvironmentLocation, utcMs: number): SolarPosition {
  if (!Number.isFinite(utcMs)) throw new RangeError("Invalid UTC time.");
  // The procedural test field has no geographic origin; use Montréal only as its visual default.
  const origin = location.origin.lat !== null && location.origin.lon !== null
    ? location.origin : ENVIRONMENT_LOCATIONS.montreal.origin;
  const lat = origin.lat!, lon = origin.lon!;
  const jd = utcMs / 86400000 + 2440587.5;
  const t = (jd - 2451545) / 36525;
  const l0 = (280.46646 + t * (36000.76983 + 0.0003032 * t)) % 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c = sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + sin(2 * m) * (0.019993 - 0.000101 * t) + sin(3 * m) * 0.000289;
  const omega = 125.04 - 1934.136 * t;
  const lambda = l0 + c - 0.00569 - 0.00478 * sin(omega);
  const eps0 = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * cos(omega);
  const decl = Math.asin(sin(eps) * sin(lambda)) / D;
  const y = Math.tan(eps * D / 2) ** 2;
  const eq = 4 / D * (
    y * sin(2 * l0) - 2 * e * sin(m) + 4 * e * y * sin(m) * cos(2 * l0)
    - 0.5 * y * y * sin(4 * l0) - 1.25 * e * e * sin(2 * m)
  );
  const minutes = ((utcMs / 60000) % 1440 + 1440) % 1440;
  const trueSolar = ((minutes + eq + 4 * lon) % 1440 + 1440) % 1440;
  const hourAngle = trueSolar / 4 - 180;
  const up = sin(lat) * sin(decl) + cos(lat) * cos(decl) * cos(hourAngle);
  const north = cos(lat) * sin(decl) - sin(lat) * cos(decl) * cos(hourAngle);
  const east = -cos(decl) * sin(hourAngle);
  const elevationDeg = Math.asin(Math.max(-1, Math.min(1, up))) / D;
  return {
    elevationDeg,
    apparentElevationDeg: elevationDeg + atmosphericRefractionDeg(elevationDeg),
    azimuthDeg: (Math.atan2(east, north) / D + 360) % 360,
    directionNed: { x: north, y: east, z: 0 - up },
  };
}

/** Convert a map-local civil date and hour to UTC using the location's IANA time zone. */
export function localTimeToUtc(date: string, hour: number, timeZone: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  throwCheck(match, hour);
  const m = match!;
  const naive = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + hour * 3600000;
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const offset = (utc: number): number => {
    const parts = fmt.formatToParts(new Date(utc));
    const get = (type: string): number => Number(parts.find(p => p.type === type)?.value);
    const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    return asUtc - Math.floor(utc / 1000) * 1000;
  };
  const first = naive - offset(naive);
  return naive - offset(first);
}

function throwCheck(match: RegExpExecArray | null, hour: number): void {
  if (!match || !Number.isFinite(hour) || hour < 0 || hour > 24) throw new RangeError("Invalid local date or hour.");
}

/** NOAA solar calculator refraction correction, degrees, for a geometric elevation in degrees. */
export function atmosphericRefractionDeg(elevationDeg: number): number {
  if (elevationDeg > 85) return 0;
  const te = Math.tan(elevationDeg * D);
  let c: number;
  if (elevationDeg > 5) c = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
  else if (elevationDeg > -0.575) {
    const e = elevationDeg;
    c = 1735 + e * (-518.2 + e * (103.4 + e * (-12.79 + e * 0.711)));
  } else c = -20.774 / te;
  return c / 3600;
}
