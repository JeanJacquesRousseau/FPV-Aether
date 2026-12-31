import type { LocationDefinition } from "../data/locationsCatalog";
import type { World } from "../world/types";

interface GeodataLike extends World {
  getTerrainElevationM(north: number, east: number): number;
  getEnvironmentWaterSurfaceElevationM(north: number, east: number): number | null;
  getEnvironmentRevision(): number;
  listBuildings(): ReadonlyArray<{ id: string; heightM: number; ring: Array<[number, number]> }>;
}

function asGeodata(world: World): GeodataLike | null {
  if (world.kind !== "geodata") return null;
  const candidate = world as GeodataLike;
  return typeof candidate.listBuildings === "function" ? candidate : null;
}
import {
  ChunkedEnvironmentWorld, chunkIndex, ENVIRONMENT_LOCATIONS,
  type EnvironmentChunk, type MapBuilding,
} from "./maps";
import {
  CHUNK_SIZE_M,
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
  if (locationId === "puerto-plata") return "puerto-plata-calm-sunny";
  if (locationId === "cabarete") return "cabarete-trades";
  return "calm";
}

const EMPTY_BUILDINGS: readonly BuildingProxy[] = Object.freeze([]);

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

  // The index is an immutable snapshot of the buildings loaded with this world.
  const geodata = asGeodata(world);
  const index = geodata ? indexBuildings(geodata, origin, location.id) : null;

  return {
    origin,
    frame: NED_FRAME,
    locationId: usedFallback ? "test-field" : location.id,
    get revision(): number {
      return geodata ? (index?.revision ?? 0) + geodata.getEnvironmentRevision() : 0;
    },
    getGroundDown: (north, east) => world.getGroundDown(north, east),
    getTerrainElevationM: (north, east) => {
      if (geodata) return geodata.getTerrainElevationM(north, east);
      return origin.elevationM;
    },
    getWaterSurfaceElevationM: (north, east) => {
      if (geodata) return geodata.getEnvironmentWaterSurfaceElevationM(north, east);
      return null;
    },
    getNearbyBuildings: (north, east) => index ? index.getNearbyBuildings(north, east) : EMPTY_BUILDINGS,
    forEachNearbyBuilding: (north, east, visitor) => {
      if (index) index.forEachNearbyBuilding(north, east, visitor);
    },
    getDataQuality: () => (geodata ? "open" : "unknown"),
  };
}

/** Build the per-512 m chunk index once, when the world is attached. */
function indexBuildings(world: GeodataLike, origin: EnvironmentLocation["origin"], locationId: string): ChunkedEnvironmentWorld {
  const chunks = new Map<string, { chunk: EnvironmentChunk; buildings: MapBuilding[] }>();
  for (const building of world.listBuildings()) {
    const ring = building.ring;
    if (ring.length < 3) continue;
    let minH = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const point = ring[i]!;
      const h = world.getTerrainElevationM(point[0], point[1]);
      if (Number.isFinite(h)) minH = Math.min(minH, h);
    }
    if (!Number.isFinite(minH)) minH = 0;
    const first = ring[0]!;
    if (!Number.isFinite(first[0]) || !Number.isFinite(first[1]) || !(building.heightM > 0)) continue;
    const { chunkNorth: cn, chunkEast: ce } = chunkIndex(first[0], first[1]);
    const id = String(cn) + "_" + String(ce);
    let entry = chunks.get(id);
    if (!entry) {
      const buildings: MapBuilding[] = [];
      entry = {
        buildings,
        chunk: {
          id,
          boundsLocal: [cn * CHUNK_SIZE_M, ce * CHUNK_SIZE_M, (cn + 1) * CHUNK_SIZE_M, (ce + 1) * CHUNK_SIZE_M],
          dataQuality: "open",
          buildings,
        },
      };
      chunks.set(id, entry);
    }
    entry.buildings.push({
      sourceId: building.id,
      footprint: ring,
      baseElevationM: minH,
      topElevationM: minH + building.heightM,
    });
  }
  const index = new ChunkedEnvironmentWorld({ id: locationId, origin, frame: NED_FRAME });
  index.addChunks(Array.from(chunks.values(), entry => entry.chunk));
  return index;
}
