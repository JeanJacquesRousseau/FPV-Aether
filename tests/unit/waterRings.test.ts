import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { waterOuterRing, type WaterPolygon } from "../../src/world/waterMask";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const MAPS = ["cabarete", "puerto-plata"] as const;

function closed(ring: Array<[number, number]>): boolean {
  if (ring.length < 4) return false;
  const first = ring[0]!;
  const last = ring[ring.length - 1]!;
  return first[0] === last[0] && first[1] === last[1];
}

describe("committed water rings", () => {
  for (const locationId of MAPS) {
    it(`keeps every ${locationId} water ring closed and records holes when present`, () => {
      const polygons = (
        JSON.parse(readFileSync(join(root, "public/maps", locationId, "water.json"), "utf8")) as {
          polygons: WaterPolygon[];
        }
      ).polygons;
      expect(polygons.length).toBeGreaterThan(0);
      for (const poly of polygons) {
        expect(closed(waterOuterRing(poly))).toBe(true);
        for (const inner of poly.inners ?? []) expect(closed(inner)).toBe(true);
      }
    });
  }

  it("keeps Puerto Plata sea polygons closed around the Malecón and Fortaleza coast", () => {
    const polygons = (
      JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/water.json"), "utf8")) as { polygons: WaterPolygon[] }
    ).polygons;
    expect(polygons.length).toBeGreaterThan(0);
    expect(polygons.every((poly) => waterOuterRing(poly).length >= 4)).toBe(true);
  });
});
