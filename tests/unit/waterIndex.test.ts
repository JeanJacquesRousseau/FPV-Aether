import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { polygonsContainPoint, WaterPolygonIndex, waterOuterRing, type WaterPolygon } from "../../src/world/waterMask";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function loadMontrealPolygons(): WaterPolygon[] {
  return (JSON.parse(readFileSync(join(root, "public/maps/montreal/water.json"), "utf8")) as { polygons: WaterPolygon[] })
    .polygons;
}

function polygonBounds(polygons: WaterPolygon[]): { minN: number; maxN: number; minE: number; maxE: number } {
  let minN = Infinity;
  let maxN = -Infinity;
  let minE = Infinity;
  let maxE = -Infinity;
  for (const poly of polygons) {
    for (const [north, east] of waterOuterRing(poly)) {
      minN = Math.min(minN, north);
      maxN = Math.max(maxN, north);
      minE = Math.min(minE, east);
      maxE = Math.max(maxE, east);
    }
  }
  return { minN, maxN, minE, maxE };
}

describe("water polygon index", () => {
  it("matches brute-force classification on 5,000 Montréal sample points", () => {
    const polygons = loadMontrealPolygons();
    expect(polygons.length).toBeGreaterThan(0);
    const index = new WaterPolygonIndex(polygons);
    const bounds = polygonBounds(polygons);
    let seed = 0x9e3779b9;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    for (let i = 0; i < 5000; i++) {
      const north = bounds.minN + random() * (bounds.maxN - bounds.minN);
      const east = bounds.minE + random() * (bounds.maxE - bounds.minE);
      expect(index.contains(north, east)).toBe(polygonsContainPoint(polygons, north, east));
    }
  });

  it("averages under 0.04 ms for 10,000 Montréal water queries", () => {
    const polygons = loadMontrealPolygons();
    const index = new WaterPolygonIndex(polygons);
    const bounds = polygonBounds(polygons);
    const points: Array<[number, number]> = [];
    let seed = 123456789;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    for (let i = 0; i < 10000; i++) {
      points.push([
        bounds.minN + random() * (bounds.maxN - bounds.minN),
        bounds.minE + random() * (bounds.maxE - bounds.minE),
      ]);
    }
    for (const [north, east] of points) index.contains(north, east);
    const start = performance.now();
    let hits = 0;
    for (const [north, east] of points) {
      if (index.contains(north, east)) hits += 1;
    }
    const elapsedMs = performance.now() - start;
    const averageMs = elapsedMs / points.length;
    console.log(`montreal water index average ${averageMs.toFixed(5)} ms over ${points.length} queries`);
    expect(hits).toBeGreaterThan(0);
    expect(averageMs).toBeLessThan(0.04);
  });
});
