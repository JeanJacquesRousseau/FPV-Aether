import type { SurfaceKind, SurfaceMaterial } from "../physics/types";

export interface OsmTags {
  highway?: string;
  surface?: string;
  landuse?: string;
  leisure?: string;
  natural?: string;
  building?: string;
  amenity?: string;
  material?: string;
  "building:material"?: string;
  waterway?: string;
  water?: string;
}

/**
 * Collision material mapping.
 *
 * | Source | Tags | Material |
 * | --- | --- | --- |
 * | Water polygons / coastal sea | water index | water |
 * | Olympic landmark GLB | landmark mesh | concrete |
 * | Roads | highway=* with surface=asphalt/paved/concrete, or default paved roads | asphalt |
 * | Roads | highway=* with surface=concrete | concrete |
 * | Roads | highway=boardwalk/bridge with surface=wood, or material=wood | wood |
 * | Buildings | building=* default | concrete |
 * | Buildings | building:material/material wood, or building=hut/cabin | wood |
 * | Landuse | grass, meadow, park, forest, recreation_ground, village_green, farmland | grass |
 * | Landuse | industrial, commercial, retail, construction | concrete |
 * | Landuse | winter_sports, or natural=snow/glacier | snow |
 * | Default terrain | no matching road or landuse | grass |
 */
export function materialFromOsmTags(tags: OsmTags | undefined, surface?: SurfaceKind): SurfaceMaterial {
  if (surface === "water") return "water";
  if (surface === "landmark") return "concrete";
  if (!tags) {
    if (surface === "building") return "concrete";
    return "grass";
  }
  const materialTag = (tags.material ?? tags["building:material"] ?? tags.surface ?? "").toLowerCase();
  if (materialTag.includes("wood") || materialTag.includes("timber")) return "wood";
  if (materialTag.includes("concrete")) return "concrete";
  if (materialTag.includes("asphalt") || (materialTag.includes("paved") && !materialTag.includes("unpaved"))) return "asphalt";
  if (materialTag === "snow" || materialTag === "ice") return "snow";
  if (tags.natural === "snow" || tags.natural === "glacier" || tags.landuse === "winter_sports") return "snow";
  if (tags.waterway || tags.natural === "water" || tags.water) return "water";
  if (tags.highway) {
    if (tags.highway === "boardwalk" || tags.surface === "wood") return "wood";
    if (tags.surface === "concrete") return "concrete";
    if (
      tags.highway === "track" ||
      tags.highway === "path" ||
      tags.surface === "unpaved" ||
      tags.surface === "grass" ||
      tags.surface === "dirt" ||
      tags.surface === "ground" ||
      tags.surface === "gravel"
    ) {
      return "grass";
    }
    return "asphalt";
  }
  if (tags.building) {
    if (tags.building === "hut" || tags.building === "cabin" || tags.building === "shed") return "wood";
    return "concrete";
  }
  const land = `${tags.landuse ?? ""} ${tags.leisure ?? ""} ${tags.natural ?? ""}`.toLowerCase();
  if (/(grass|meadow|park|forest|recreation_ground|village_green|farmland|pitch|garden)/.test(land)) return "grass";
  if (/(industrial|commercial|retail|construction|residential)/.test(land)) return "concrete";
  if (surface === "building") return "concrete";
  return "grass";
}

export interface SurfacePolygon {
  material: SurfaceMaterial;
  outer: Array<[number, number]>;
  inners?: Array<Array<[number, number]>>;
}

export interface SurfaceWay {
  material: SurfaceMaterial;
  widthM: number;
  line: Array<[number, number]>;
}

function pointInRing(north: number, east: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ni, ei] = ring[i]!;
    const [nj, ej] = ring[j]!;
    const intersects = ei > east !== ej > east && north < ((nj - ni) * (east - ei)) / (ej - ei + 0.0) + ni;
    if (intersects) inside = !inside;
  }
  return inside;
}

function distToSegment(north: number, east: number, a: [number, number], b: [number, number]): number {
  const dn = b[0] - a[0];
  const de = b[1] - a[1];
  const len2 = dn * dn + de * de;
  const t = len2 <= 1e-9 ? 0 : Math.max(0, Math.min(1, ((north - a[0]) * dn + (east - a[1]) * de) / len2));
  return Math.hypot(north - (a[0] + dn * t), east - (a[1] + de * t));
}

function ringBounds(ring: Array<[number, number]>): { minN: number; maxN: number; minE: number; maxE: number } {
  let minN = Infinity;
  let maxN = -Infinity;
  let minE = Infinity;
  let maxE = -Infinity;
  for (const [north, east] of ring) {
    minN = Math.min(minN, north);
    maxN = Math.max(maxN, north);
    minE = Math.min(minE, east);
    maxE = Math.max(maxE, east);
  }
  return { minN, maxN, minE, maxE };
}

export function materialAtPoint(
  north: number,
  east: number,
  polygons: SurfacePolygon[],
  ways: SurfaceWay[],
  fallback: SurfaceMaterial = "grass",
): SurfaceMaterial {
  for (const way of ways) {
    const pad = way.widthM / 2;
    for (let i = 0; i < way.line.length - 1; i++) {
      const a = way.line[i]!;
      const b = way.line[i + 1]!;
      if (north < Math.min(a[0], b[0]) - pad || north > Math.max(a[0], b[0]) + pad) continue;
      if (east < Math.min(a[1], b[1]) - pad || east > Math.max(a[1], b[1]) + pad) continue;
      if (distToSegment(north, east, a, b) <= pad) return way.material;
    }
  }
  for (const poly of polygons) {
    const bounds = ringBounds(poly.outer);
    if (north < bounds.minN || north > bounds.maxN || east < bounds.minE || east > bounds.maxE) continue;
    if (!pointInRing(north, east, poly.outer)) continue;
    if ((poly.inners ?? []).some((inner) => pointInRing(north, east, inner))) continue;
    return poly.material;
  }
  return fallback;
}
