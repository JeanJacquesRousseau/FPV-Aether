import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseLocationsCatalog, type LocationDefinition } from "../../src/data/locationsCatalog";
import { GLTF_RENDER_BASIS, TILES_RENDER_BASIS, nedFrdQuatToRender, nedToRender, renderToNed, type RenderBasis } from "../../src/physics/frames";
import { quatFromYaw, quatRotate, type Vec3 } from "../../src/physics/math";
import { headingToYawRad, tilesHeadingToYawRad } from "../../src/world/heading";
import { TestFieldWorld } from "../../src/world/testField";
import { TilesWorld } from "../../src/world/tilesWorld";
import type { World } from "../../src/world/types";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));

function worldFor(location: LocationDefinition): World {
  if (location.kind === "procedural") return new TestFieldWorld();
  return {
    id: location.id,
    kind: "geodata",
    renderBasis: GLTF_RENDER_BASIS,
  } as World;
}

function renderStep(basis: RenderBasis, northM: number, eastM: number): Vec3 {
  return nedToRender({ x: northM, y: eastM, z: 0 }, basis);
}

describe("world geography matches published NED", () => {
  for (const location of catalog.locations) {
    it(`${location.id}: north and east unit steps map to +N and +E`, () => {
      const world = worldFor(location);
      const northNed = renderToNed(renderStep(world.renderBasis, 1, 0), world.renderBasis);
      const eastNed = renderToNed(renderStep(world.renderBasis, 0, 1), world.renderBasis);

      expect(northNed.x).toBeGreaterThan(0.99);
      expect(Math.abs(northNed.y)).toBeLessThan(0.01);
      expect(Math.abs(northNed.z)).toBeLessThan(0.01);

      expect(eastNed.y).toBeGreaterThan(0.99);
      expect(Math.abs(eastNed.x)).toBeLessThan(0.01);
      expect(Math.abs(eastNed.z)).toBeLessThan(0.01);
    });

    it(`${location.id}: heading 0 points +N and heading 90 points +E`, () => {
      const world = worldFor(location);
      const north = quatRotate(quatFromYaw(headingToYawRad(0)), { x: 1, y: 0, z: 0 });
      const east = quatRotate(quatFromYaw(headingToYawRad(90)), { x: 1, y: 0, z: 0 });
      const northRender = quatRotate(nedFrdQuatToRender(quatFromYaw(headingToYawRad(0)), world.renderBasis), {
        x: 0,
        y: 0,
        z: -1,
      });

      expect(north.x).toBeGreaterThan(0.99);
      expect(Math.abs(north.y)).toBeLessThan(0.01);
      expect(east.y).toBeGreaterThan(0.99);
      expect(Math.abs(east.x)).toBeLessThan(0.01);
      expect(northRender.z).toBeLessThan(-0.99);
    });
  }

  it("keeps the tiles render basis on +X west, +Y up, +Z north", () => {
    const tiles = new TilesWorld(
      {
        id: "tiles-fixture",
        name: "Tiles fixture",
        spawn: { lat: 45.5, lon: -73.6, altM: 20, headingDeg: 0, aglM: 10 },
      },
      { googleMapsApiKey: "", cesiumIonToken: "" },
    );
    expect(tiles.renderBasis).toEqual(TILES_RENDER_BASIS);
    expect(renderToNed({ x: 0, y: 0, z: 1 }, TILES_RENDER_BASIS).x).toBeGreaterThan(0.99);
    expect(renderToNed({ x: -1, y: 0, z: 0 }, TILES_RENDER_BASIS).y).toBeGreaterThan(0.99);
    expect(tilesHeadingToYawRad(0)).toBeCloseTo(0, 6);
    expect(tilesHeadingToYawRad(90)).toBeCloseTo(Math.PI / 2, 6);
  });
});
