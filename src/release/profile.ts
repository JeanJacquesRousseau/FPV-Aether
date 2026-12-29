import type { AircraftCatalog, AircraftDefinition } from "../data/aircraftCatalog";
import type { LocationDefinition, LocationSpawn, LocationsCatalog } from "../data/locationsCatalog";

/**
 * First-release vertical slice. Maps can replace the spawn block in a follow-up
 * without touching the rest of the catalog, worlds, or weather presets.
 *
 * Heading is degrees true, clockwise from north. NED yaw = heading * π/180,
 * so heading 90° is yaw +π/2.
 */
export interface ReleaseSpawn {
  id: string;
  name: string;
  lat: number;
  lon: number;
  headingDeg: number;
  aglM: number;
  /** Maps Terrarium elevation at this lat/lon. Runtime spawn uses sampled terrain + aglM. */
  mapsTerrainElevationM: number;
  source: string;
}

export interface ReleaseProfile {
  id: "slice-1";
  summary: string;
  aircraftId: string;
  aircraftLabel: string;
  locationId: string;
  locationLabel: string;
  defaultSpawnId: string;
  weatherPresetId: "calm";
  weatherLabel: string;
  spawns: ReleaseSpawn[];
}

export const RELEASE_PROFILE: ReleaseProfile = {
  id: "slice-1",
  summary: "DJI FPV · Puerto Plata Malecón · Calm & sunny",
  aircraftId: "dji-fpv",
  aircraftLabel: "DJI FPV",
  locationId: "puerto-plata",
  locationLabel: "Puerto Plata Malecón",
  defaultSpawnId: "pp-malecon",
  weatherPresetId: "calm",
  weatherLabel: "Calm & sunny",
  spawns: [
    {
      id: "pp-malecon",
      name: "Malecón de Puerto Plata",
      lat: 19.79828,
      lon: -70.6868,
      headingDeg: 305,
      aglM: 10,
      mapsTerrainElevationM: 10.8,
      source: "https://www.openstreetmap.org/way/543015485",
    },
    {
      id: "pp-fortaleza-san-felipe",
      name: "Fortaleza San Felipe",
      lat: 19.804147,
      lon: -70.695883,
      headingDeg: 125,
      aglM: 30,
      mapsTerrainElevationM: 9.5,
      source: "https://www.openstreetmap.org/way/254282388",
    },
  ],
};

export function isDevCatalogEnabled(
  search = typeof window === "undefined" ? "" : window.location.search,
  envFlag = typeof import.meta === "undefined" ? "" : String(import.meta.env.VITE_DEV_CATALOG ?? ""),
): boolean {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  if (params.get("dev") === "1") return true;
  return envFlag === "1" || envFlag === "true";
}

export function releaseSpawnToLocationSpawn(spawn: ReleaseSpawn): LocationSpawn {
  return {
    id: spawn.id,
    name: spawn.name,
    lat: spawn.lat,
    lon: spawn.lon,
    altM: spawn.mapsTerrainElevationM + spawn.aglM,
    headingDeg: spawn.headingDeg,
    aglM: spawn.aglM,
    terrainElevationM: spawn.mapsTerrainElevationM,
    source: spawn.source,
  };
}

export function applyReleaseSpawns(location: LocationDefinition): LocationDefinition {
  if (location.id !== RELEASE_PROFILE.locationId) return location;
  return {
    ...location,
    defaultSpawnId: RELEASE_PROFILE.defaultSpawnId,
    spawns: RELEASE_PROFILE.spawns.map(releaseSpawnToLocationSpawn),
  };
}

export function visibleAircraft(catalog: AircraftCatalog, dev: boolean): AircraftDefinition[] {
  if (dev) return catalog.aircraft.filter((item) => item.active);
  return catalog.aircraft.filter((item) => item.id === RELEASE_PROFILE.aircraftId);
}

export function visibleLocations(catalog: LocationsCatalog, dev: boolean): LocationDefinition[] {
  const locations = dev
    ? catalog.locations
    : catalog.locations.filter((item) => item.id === RELEASE_PROFILE.locationId);
  return locations.map((item) => (item.id === RELEASE_PROFILE.locationId ? applyReleaseSpawns(item) : item));
}

export function releaseWeatherPresetId(dev: boolean, locationId: string, fallback: string): string {
  if (!dev && locationId === RELEASE_PROFILE.locationId) return RELEASE_PROFILE.weatherPresetId;
  return fallback;
}
