import type { LocationDefinition } from "../data/locationsCatalog";
import type { World } from "../world/types";
import { GeodataWorld } from "../world/geodataWorld";
import { fitBuilding } from "./maps";
import { ENVIRONMENT_LOCATIONS } from "./maps";
import {
  NED_FRAME,
  type BuildingProxy,
  type EnvironmentLocation,
  type EnvironmentWorld,
} from "./types";

export interface LocationHints {
  location: EnvironmentLocation;
  timeZone: string;
  lat: number | null;
  lon: number | null;
}

export function locationHints(locationId: string, fallbackToTestField: boolean): LocationHints {
  const id = fallbackToTestField ? "test-field" : locationId;
  const known = ENVIRONMENT_LOCATIONS[id as keyof typeof ENVIRONMENT_LOCATIONS]
    ?? ENVIRONMENT_LOCATIONS["test-field"];
  return {
    location: known,
    timeZone: known.timeZone,
    lat: known.origin.lat,
    lon: known.origin.lon,
  };
}

export function defaultPresetForLocation(locationId: string): string {
  if (locationId === "montreal" || locationId === "mtl-olympic-stadium") return "snow";
  if (locationId === "puerto-plata") return "puerto-plata-trades";
  if (locationId === "cabarete") return "cabarete-trades";
  return "calm";
}

/** Wrap the loaded sim world as an EnvironmentWorld. Missing shelter data means no sheltering. */
export function environmentWorldFrom(
  world: World,
  location: LocationDefinition,
  usedFallback: boolean,
): EnvironmentWorld {
  const hints = locationHints(location.id, usedFallback || world.kind === "procedural");
  const origin = usedFallback || world.kind === "procedural"
    ? { lat: hints.lat, lon: hints.lon, elevationM: 0 }
    : {
        lat: location.origin.lat,
        lon: location.origin.lon,
        elevationM: location.origin.elevationM,
      };

  const buildings = world instanceof GeodataWorld ? indexBuildings(world) : [];

  return {
    origin,
    frame: NED_FRAME,
    locationId: usedFallback ? "test-field" : location.id,
    getGroundDown: (north, east) => world.getGroundDown(north, east),
    getTerrainElevationM: (north, east) => {
      if (world instanceof GeodataWorld) return world.getTerrainElevationM(north, east);
      return origin.elevationM;
    },
    getWaterSurfaceElevationM: (north, east) => {
      if (world instanceof GeodataWorld) return world.getWaterSurfaceElevationM(north, east);
      return null;
    },
    forEachNearbyBuilding: (north, east, visitor) => {
      for (const building of buildings) {
        const reach = Math.hypot(building.halfLengthM, building.halfWidthM) + 80;
        if (Math.hypot(building.centerNorth - north, building.centerEast - east) <= reach) {
          visitor(building);
        }
      }
    },
    getDataQuality: () => (world instanceof GeodataWorld ? "open" : "unknown"),
  };
}

function indexBuildings(world: GeodataWorld): BuildingProxy[] {
  const out: BuildingProxy[] = [];
  for (const building of world.listBuildings()) {
    const ring = building.ring;
    if (ring.length < 3) continue;
    let minH = Infinity;
    for (const [north, east] of ring) {
      const h = world.getTerrainElevationM(north, east);
      if (Number.isFinite(h)) minH = Math.min(minH, h);
    }
    if (!Number.isFinite(minH)) minH = 0;
    const proxy = fitBuilding({
      sourceId: building.id,
      footprint: ring,
      baseElevationM: minH,
      topElevationM: minH + building.heightM,
    });
    if (proxy) out.push(proxy);
  }
  return out;
}
