import type { LocationDefinition } from "../data/locationsCatalog";
import { hasMapKey, type MapKeys } from "./mapKeys";
import { TestFieldWorld } from "./testField";
import type { World, WorldLoadContext } from "./types";

export interface LoadedWorld {
  world: World;
  requested: LocationDefinition;
  banner: string | null;
  attributions: string[];
  usedFallback: boolean;
}

/**
 * Loads the requested location. Tiles locations without a key, or that fail to
 * load, fall back to the procedural test field so the sim stays flyable.
 */
export async function loadLocationWorld(
  location: LocationDefinition,
  keys: MapKeys,
  context: WorldLoadContext,
  previous: World | null,
): Promise<LoadedWorld> {
  previous?.unload();

  if (location.kind === "procedural") {
    const world = new TestFieldWorld();
    const result = await world.load(context);
    return {
      world,
      requested: location,
      banner: result.fallbackReason,
      attributions: result.attributions,
      usedFallback: false,
    };
  }

  if (!hasMapKey(keys)) {
    const world = new TestFieldWorld();
    await world.load(context);
    return {
      world,
      requested: location,
      banner: `Map key needed for ${location.name}. Add a Google Maps API key or a Cesium ion token in Settings. Flying the test field instead.`,
      attributions: [],
      usedFallback: true,
    };
  }

  const { TilesWorld } = await import("./tilesWorld");
  const tiles = new TilesWorld(location, keys);
  const result = await tiles.load(context);
  if (result.ok) {
    return {
      world: tiles,
      requested: location,
      banner: location.provisional ? `${location.name}: provisional spawn. ${location.notes}` : null,
      attributions: result.attributions,
      usedFallback: false,
    };
  }

  tiles.unload();
  const fallback = new TestFieldWorld();
  await fallback.load(context);
  return {
    world: fallback,
    requested: location,
    banner: result.fallbackReason,
    attributions: [],
    usedFallback: true,
  };
}
