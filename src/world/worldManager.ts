import type { LocationDefinition } from "../data/locationsCatalog";
import { GeodataWorld } from "./geodataWorld";
import { hasGoogleMapsKey, type MapKeys } from "./mapKeys";
import { TestFieldWorld } from "./testField";
import type { Attribution, World, WorldLoadContext } from "./types";

export interface LoadedWorld {
  world: World;
  requested: LocationDefinition;
  banner: string | null;
  attributions: string[];
  attributionItems: Attribution[];
  usedFallback: boolean;
}

/**
 * Loads the requested location. Real-world sites always try open data first.
 * A missing Google key never falls back to the test field.
 */
export async function loadLocationWorld(
  location: LocationDefinition,
  _keys: MapKeys,
  context: WorldLoadContext,
  previous: World | null,
  spawnId?: string,
  options: { deferArt?: boolean } = {},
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
      attributionItems: result.attributionItems ?? [],
      usedFallback: false,
    };
  }

  const geodata = new GeodataWorld(location, spawnId);
  const result = await geodata.load(context, options);
  if (result.ok) {
    return {
      world: geodata,
      requested: location,
      banner: null,
      attributions: result.attributions,
      attributionItems: result.attributionItems ?? result.attributions.map((text) => ({ type: "text", text })),
      usedFallback: false,
    };
  }

  geodata.unload();
  const fallback = new TestFieldWorld();
  await fallback.load(context);
  return {
    world: fallback,
    requested: location,
    banner: result.fallbackReason ?? `${location.name} open-data map failed. Flying the test field instead.`,
    attributions: [],
    attributionItems: [],
    usedFallback: true,
  };
}

export function googleKeyPresent(keys: MapKeys): boolean {
  return hasGoogleMapsKey(keys);
}
