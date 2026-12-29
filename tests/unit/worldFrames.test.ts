import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { nedToRender, renderToNed } from "../../src/coords/nedRender";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { quatFromYaw, quatRotate } from "../../src/physics/math";
import { headingToYawRad } from "../../src/world/heading";
import { Vector3 } from "three";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));

describe("world geography matches published NED", () => {
  for (const location of catalog.locations) {
    it(`${location.id}: north and east unit steps map to +N and +E`, () => {
      const northNed = renderToNed(nedToRender({ x: 1, y: 0, z: 0 }, new Vector3()));
      const eastNed = renderToNed(nedToRender({ x: 0, y: 1, z: 0 }, new Vector3()));

      expect(northNed.x).toBeGreaterThan(0.99);
      expect(Math.abs(northNed.y)).toBeLessThan(0.01);
      expect(Math.abs(northNed.z)).toBeLessThan(0.01);

      expect(eastNed.y).toBeGreaterThan(0.99);
      expect(Math.abs(eastNed.x)).toBeLessThan(0.01);
      expect(Math.abs(eastNed.z)).toBeLessThan(0.01);
    });

    it(`${location.id}: heading 0 points +N and heading 90 points +E`, () => {
      const north = quatRotate(quatFromYaw(headingToYawRad(0)), { x: 1, y: 0, z: 0 });
      const east = quatRotate(quatFromYaw(headingToYawRad(90)), { x: 1, y: 0, z: 0 });

      expect(north.x).toBeGreaterThan(0.99);
      expect(Math.abs(north.y)).toBeLessThan(0.01);
      expect(Math.abs(north.z)).toBeLessThan(0.01);

      expect(east.y).toBeGreaterThan(0.99);
      expect(Math.abs(east.x)).toBeLessThan(0.01);
      expect(Math.abs(east.z)).toBeLessThan(0.01);
    });
  }
});
