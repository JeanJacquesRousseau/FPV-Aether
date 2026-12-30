import { describe, expect, it } from "vitest";
import {
  assembleWaterPolygons,
  buildWaterPolygonsFromOsm,
  coastlineToPolygons,
  isWaterFeature,
  ringIsClosed,
} from "../../scripts/osmWater.mjs";

describe("OSM water assembly", () => {
  it("accepts natural=water, riverbank, and water=river tags", () => {
    expect(isWaterFeature({ natural: "water" })).toBe(true);
    expect(isWaterFeature({ waterway: "riverbank" })).toBe(true);
    expect(isWaterFeature({ water: "river" })).toBe(true);
    expect(isWaterFeature({ natural: "coastline" })).toBe(false);
  });

  it("assembles a multipolygon relation with a closed outer ring and an island hole", () => {
    const polygons = assembleWaterPolygons([
      {
        type: "relation",
        id: 10,
        tags: { natural: "water", water: "river", type: "multipolygon" },
        members: [
          {
            type: "way",
            role: "outer",
            ref: 1,
            geometry: [
              { lat: 0, lon: 0 },
              { lat: 0, lon: 4 },
            ],
          },
          {
            type: "way",
            role: "outer",
            ref: 2,
            geometry: [
              { lat: 0, lon: 4 },
              { lat: 4, lon: 4 },
              { lat: 4, lon: 0 },
              { lat: 0, lon: 0 },
            ],
          },
          {
            type: "way",
            role: "inner",
            ref: 3,
            geometry: [
              { lat: 1, lon: 1 },
              { lat: 1, lon: 2 },
              { lat: 2, lon: 2 },
              { lat: 2, lon: 1 },
              { lat: 1, lon: 1 },
            ],
          },
        ],
      },
    ]);
    expect(polygons).toHaveLength(1);
    expect(ringIsClosed(polygons[0]!.outer)).toBe(true);
    expect(polygons[0]!.inners).toHaveLength(1);
    expect(ringIsClosed(polygons[0]!.inners[0]!)).toBe(true);
  });

  it("fails loudly when relation members cannot form a closed ring", () => {
    expect(() =>
      assembleWaterPolygons([
        {
          type: "relation",
          id: 11,
          tags: { natural: "water" },
          members: [
            {
              type: "way",
              role: "outer",
              ref: 4,
              geometry: [
                { lat: 0, lon: 0 },
                { lat: 0, lon: 1 },
                { lat: 1, lon: 1 },
              ],
            },
          ],
        },
      ]),
    ).toThrow(/closed ring/);
  });

  it("closes a coastline chain against the bbox with water on the right", () => {
    const bbox = { south: 0, west: 0, north: 10, east: 10 };
    const polygons = coastlineToPolygons(
      [
        {
          type: "way",
          id: 99,
          tags: { natural: "coastline" },
          geometry: [
            { lat: 0, lon: 4 },
            { lat: 5, lon: 4 },
            { lat: 10, lon: 4 },
          ],
        },
      ],
      bbox,
    );
    expect(polygons.length).toBeGreaterThan(0);
    expect(ringIsClosed(polygons[0]!.outer)).toBe(true);
    const built = buildWaterPolygonsFromOsm(
      [
        {
          type: "way",
          id: 99,
          tags: { natural: "coastline" },
          geometry: [
            { lat: 0, lon: 4 },
            { lat: 5, lon: 4 },
            { lat: 10, lon: 4 },
          ],
        },
      ],
      bbox,
      { coastal: true },
    );
    expect(built.length).toBeGreaterThan(0);
    // Walking north, water is on the right (east).
    const sea = built[built.length - 1]!;
    const eastWater = pointInLatLon(5, 7, sea.outer);
    const westLand = pointInLatLon(5, 1, sea.outer);
    expect(eastWater).toBe(true);
    expect(westLand).toBe(false);
  });

  it("does not reverse coastline ways when joining them", () => {
    const bbox = { south: 0, west: 0, north: 10, east: 10 };
    const polygons = coastlineToPolygons(
      [
        {
          type: "way",
          id: 1,
          tags: { natural: "coastline" },
          geometry: [
            { lat: 0, lon: 4 },
            { lat: 5, lon: 4 },
          ],
        },
        {
          type: "way",
          id: 2,
          tags: { natural: "coastline" },
          geometry: [
            { lat: 5, lon: 4 },
            { lat: 10, lon: 4 },
          ],
        },
      ],
      bbox,
    );
    expect(polygons).toHaveLength(1);
    expect(pointInLatLon(5, 7, polygons[0]!.outer)).toBe(true);
    expect(pointInLatLon(5, 1, polygons[0]!.outer)).toBe(false);
  });
});

function pointInLatLon(lat: number, lon: number, ring: Array<[number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [yi, xi] = ring[i]!;
    const [yj, xj] = ring[j]!;
    const intersects = xi > lon !== xj > lon && lat < ((yj - yi) * (lon - xi)) / (xj - xi + 0.0) + yi;
    if (intersects) inside = !inside;
  }
  return inside;
}
