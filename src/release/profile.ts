import type { AircraftCatalog, AircraftDefinition } from "../data/aircraftCatalog";
import type { LocationDefinition, LocationSpawn, LocationsCatalog } from "../data/locationsCatalog";
import { createCalmConfig } from "../environment/environment";
import { PUERTO_PLATA_CALM_SUNNY, releasePresetLocalHour } from "../environment/releasePreset";
import type { EnvironmentConfig } from "../environment/types";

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
  /** Maps reference terrain elevation. Runtime spawn uses sampled terrain + aglM. */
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
  weatherPresetId: "puerto-plata-calm-sunny";
  weatherLabel: string;
  localDate: string;
  localHour: number;
  timeZone: string;
  timeScale: 0;
  realTime: false;
  densityKgM3: number;
  spawns: ReleaseSpawn[];
  bounds: {
    playable: {
      south: number;
      west: number;
      north: number;
      east: number;
      minNorth: number;
      maxNorth: number;
      minEast: number;
      maxEast: number;
      ceilingM: number;
      softMarginM: number;
      softCeilingMarginM: number;
    };
    backdrop: {
      minNorth: number;
      maxNorth: number;
      minEast: number;
      maxEast: number;
    };
  };
}

export const RELEASE_PROFILE: ReleaseProfile = {
  id: "slice-1",
  summary: "DJI FPV · Puerto Plata Malecón · Calm & sunny",
  aircraftId: "dji-fpv",
  aircraftLabel: "DJI FPV",
  locationId: "puerto-plata",
  locationLabel: "Puerto Plata Malecón",
  defaultSpawnId: "pp-malecon-promenade",
  weatherPresetId: "puerto-plata-calm-sunny",
  weatherLabel: "Calm & sunny",
  localDate: PUERTO_PLATA_CALM_SUNNY.sun.localDate,
  localHour: releasePresetLocalHour(),
  timeZone: PUERTO_PLATA_CALM_SUNNY.timeZone,
  timeScale: 0,
  realTime: false,
  densityKgM3: PUERTO_PLATA_CALM_SUNNY.atmosphere.densityKgM3,
  spawns: [
    {
      id: "pp-malecon-promenade",
      name: "Malecón promenade",
      lat: 19.79810309,
      lon: -70.68682372,
      headingDeg: 305,
      aglM: 2.5,
      mapsTerrainElevationM: 12.5,
      source: "Raw Copernicus GLO-30 reference at the promenade spawn",
    },
    {
      id: "pp-malecon-east",
      name: "Malecón east curve",
      lat: 19.79684555,
      lon: -70.68501788,
      headingDeg: 310,
      aglM: 3,
      mapsTerrainElevationM: 6.1,
      source: "Raw Copernicus GLO-30 reference at the east spawn",
    },
    {
      id: "pp-malecon-west",
      name: "Malecón west, toward the fort",
      lat: 19.79862818,
      lon: -70.68884996,
      headingDeg: 300,
      aglM: 3,
      mapsTerrainElevationM: 7.394,
      source: "Raw Copernicus GLO-30 sample at the west spawn",
    },
  ],
  bounds: {
    playable: {
      south: 19.783,
      west: -70.714,
      north: 19.8212,
      east: -70.6672,
      minNorth: -2341,
      maxNorth: 1900,
      minEast: -1900,
      maxEast: 3000,
      ceilingM: 300,
      softMarginM: 150,
      softCeilingMarginM: 30,
    },
    backdrop: {
      minNorth: -5600,
      maxNorth: 3000,
      minEast: -3600,
      maxEast: 3600,
    },
  },
};

/** Debug flight-model overrides are ignored unless the dev catalog is on. */
export function releaseFlightModelOverride(search: string, dev: boolean): string | null {
  if (!dev) return null;
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  return params.get("flightModel");
}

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

/** Extra Malecón spawns. Shown only when the dev catalog is on. */
export const DEV_MALECON_SPAWNS: ReleaseSpawn[] = [
  {
    id: "pp-fortaleza-approach",
    name: "Fortaleza San Felipe, from the Puntilla",
    lat: 19.803359,
    lon: -70.695094,
    headingDeg: 330,
    aglM: 12,
    mapsTerrainElevationM: 14.343,
    source: "Malecón hero build, conditioned GLO-30 grid",
  },
  {
    id: "pp-puntilla-overlook",
    name: "Puntilla Malecón footway by the fort",
    lat: 19.804367,
    lon: -70.695615,
    headingDeg: 125,
    aglM: 6,
    mapsTerrainElevationM: 6.997,
    source: "Malecón hero build, conditioned GLO-30 grid",
  },
  {
    id: "pp-long-beach",
    name: "Beach east of the Malecón",
    lat: 19.794372,
    lon: -70.67881,
    headingDeg: 290,
    aglM: 3,
    mapsTerrainElevationM: 2.952,
    source: "Malecón hero build, conditioned GLO-30 grid",
  },
];

export function applyReleaseSpawns(location: LocationDefinition, dev = false): LocationDefinition {
  if (location.id !== RELEASE_PROFILE.locationId) return location;
  const spawns = dev ? [...RELEASE_PROFILE.spawns, ...DEV_MALECON_SPAWNS] : RELEASE_PROFILE.spawns;
  return {
    ...location,
    defaultSpawnId: RELEASE_PROFILE.defaultSpawnId,
    spawns: spawns.map(releaseSpawnToLocationSpawn),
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
  return locations.map((item) => {
    if (item.id !== RELEASE_PROFILE.locationId) return item;
    const sliced = applyReleaseSpawns(item, dev);
    if (dev) return sliced;
    return {
      ...sliced,
      spawns: sliced.spawns.filter((spawn) => spawn.id !== "pp-fortaleza-san-felipe"),
    };
  });
}

export function releaseWeatherPresetId(dev: boolean, locationId: string, fallback: string): string {
  if (!dev && locationId === RELEASE_PROFILE.locationId) return RELEASE_PROFILE.weatherPresetId;
  return fallback;
}

/** Slice weather: calm air from the Environment preset, with the pinned density and clock. */
export function sliceEnvironmentConfig(): EnvironmentConfig {
  const preset = PUERTO_PLATA_CALM_SUNNY;
  const config = createCalmConfig();
  config.id = preset.id;
  config.wind.speed10Mps = preset.wind.speed10Mps;
  config.wind.gust10Mps = preset.wind.gust10Mps;
  config.wind.fromDeg = preset.wind.fromDeg;
  config.wind.turbulenceEnabled = preset.wind.turbulenceEnabled;
  config.wind.convectiveSigmaMps = 0;
  config.atmosphere.referenceAltitudeMslM = preset.atmosphere.referenceAltitudeMslM;
  config.atmosphere.temperatureC = preset.atmosphere.temperatureC;
  config.atmosphere.pressurePa = preset.atmosphere.pressurePa;
  config.atmosphere.relativeHumidity = preset.atmosphere.relativeHumidity;
  config.visual.cloudCover = preset.sky.clouds.coverage;
  config.visual.cloudBaseMslM = preset.sky.clouds.baseMslM;
  config.visual.visibilityM = preset.sky.visibilityM;
  config.visual.initialWetness = 0;
  config.visual.initialSnowDepthM = 0;
  return config;
}

export function sliceSpawnChoices(dev: boolean): string[] | null {
  if (dev) return null;
  return RELEASE_PROFILE.spawns.map((spawn) => spawn.id);
}
