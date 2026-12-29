import type { NedVec3 } from "./nedRender";

const WGS84_A = 6378137;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = WGS84_F * (2 - WGS84_F);

export interface GeoOrigin {
  lat: number;
  lon: number;
  elevationM: number;
}

export interface GeoPoint {
  lat: number;
  lon: number;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function geodeticToEcef(latDeg: number, lonDeg: number, heightM: number): { x: number; y: number; z: number } {
  const lat = degToRad(latDeg);
  const lon = degToRad(lonDeg);
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  return {
    x: (n + heightM) * cosLat * Math.cos(lon),
    y: (n + heightM) * cosLat * Math.sin(lon),
    z: (n * (1 - WGS84_E2) + heightM) * sinLat,
  };
}

/** WGS84 -> local NED metres at origin. heightM is AMSL. A point above the origin has negative Z. */
export function geoToNed(origin: GeoOrigin, point: GeoPoint, heightM = origin.elevationM): NedVec3 {
  const ecef = geodeticToEcef(point.lat, point.lon, heightM);
  const originEcef = geodeticToEcef(origin.lat, origin.lon, origin.elevationM);
  const dx = ecef.x - originEcef.x;
  const dy = ecef.y - originEcef.y;
  const dz = ecef.z - originEcef.z;
  const lat = degToRad(origin.lat);
  const lon = degToRad(origin.lon);
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);
  const east = -sinLon * dx + cosLon * dy;
  const north = -sinLat * cosLon * dx - sinLat * sinLon * dy + cosLat * dz;
  const up = cosLat * cosLon * dx + cosLat * sinLon * dy + sinLat * dz;
  return { x: north, y: east, z: -up };
}

export function nedToGeo(origin: GeoOrigin, ned: NedVec3): GeoPoint & { heightM: number } {
  const lat = degToRad(origin.lat);
  const lon = degToRad(origin.lon);
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);
  const north = ned.x;
  const east = ned.y;
  const up = -ned.z;
  const dx = -sinLat * cosLon * north - sinLon * east + cosLat * cosLon * up;
  const dy = -sinLat * sinLon * north + cosLon * east + cosLat * sinLon * up;
  const dz = cosLat * north + sinLat * up;
  const originEcef = geodeticToEcef(origin.lat, origin.lon, origin.elevationM);
  return ecefToGeodetic(originEcef.x + dx, originEcef.y + dy, originEcef.z + dz);
}

function ecefToGeodetic(x: number, y: number, z: number): GeoPoint & { heightM: number } {
  const lon = Math.atan2(y, x);
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - WGS84_E2));
  for (let i = 0; i < 6; i++) {
    const sinLat = Math.sin(lat);
    const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
    lat = Math.atan2(z + WGS84_E2 * n * sinLat, p);
  }
  const sinLat = Math.sin(lat);
  const n = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  const heightM = p / Math.cos(lat) - n;
  return { lat: radToDeg(lat), lon: radToDeg(lon), heightM };
}

/** Reference AMSL altitude = terrain elevation + AGL. */
export function spawnAltitudeM(terrainElevationM: number, aglM: number): number {
  return terrainElevationM + aglM;
}

export function headingDegToYawRad(headingDeg: number): number {
  return (headingDeg * Math.PI) / 180;
}
