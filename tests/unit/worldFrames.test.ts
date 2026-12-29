import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseLocationsCatalog, type LocationDefinition } from "../../src/data/locationsCatalog";
import { renderQuatToNedFrd, renderToNed, type RenderBasis } from "../../src/physics/frames";
import { quatFromYaw, quatRotate, type Vec3 } from "../../src/physics/math";
import { testFieldHeadingToYawRad, tilesHeadingToYawRad } from "../../src/world/heading";
import { TestFieldWorld } from "../../src/world/testField";
import { TilesWorld } from "../../src/world/tilesWorld";
import type { World } from "../../src/world/types";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));

const WGS84_A = 6378137;
const WGS84_F = 1 / 298.257223563;
const WGS84_E2 = WGS84_F * (2 - WGS84_F);

function worldFor(location: LocationDefinition): World {
  if (location.kind === "procedural") return new TestFieldWorld();
  return new TilesWorld(location, { googleMapsApiKey: "", cesiumIonToken: "" });
}

function geodeticToEcef(latDeg: number, lonDeg: number, heightM: number): Vec3 {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const primeVertical = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinLat * sinLat);
  return {
    x: (primeVertical + heightM) * cosLat * Math.cos(lon),
    y: (primeVertical + heightM) * cosLat * Math.sin(lon),
    z: (primeVertical * (1 - WGS84_E2) + heightM) * sinLat,
  };
}

/** Local ENU axes at the anchor, expressed in ECEF. */
function enuAxes(latDeg: number, lonDeg: number): { east: Vec3; north: Vec3; up: Vec3 } {
  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const sinLon = Math.sin(lon);
  const cosLon = Math.cos(lon);
  return {
    east: { x: -sinLon, y: cosLon, z: 0 },
    north: { x: -sinLat * cosLon, y: -sinLat * sinLon, z: cosLat },
    up: { x: cosLat * cosLon, y: cosLat * sinLon, z: sinLat },
  };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

/**
 * ReorientationPlugin frame at the anchor: +X west, +Y up, +Z north.
 * A geographic ECEF step is projected onto that frame.
 */
function ecefDeltaToTilesRender(delta: Vec3, latDeg: number, lonDeg: number): Vec3 {
  const axes = enuAxes(latDeg, lonDeg);
  return {
    x: -dot(delta, axes.east),
    y: dot(delta, axes.up),
    z: dot(delta, axes.north),
  };
}

function geographicRenderStep(location: LocationDefinition, basis: RenderBasis, northM: number, eastM: number): Vec3 {
  if (location.kind === "procedural" || location.spawn.lat === null || location.spawn.lon === null) {
    return {
      x: basis.north.x * northM + basis.east.x * eastM,
      y: basis.north.y * northM + basis.east.y * eastM,
      z: basis.north.z * northM + basis.east.z * eastM,
    };
  }
  const lat = location.spawn.lat;
  const lon = location.spawn.lon;
  const height = location.spawn.altM;
  const anchor = geodeticToEcef(lat, lon, height);
  const axes = enuAxes(lat, lon);
  const moved = {
    x: anchor.x + axes.north.x * northM + axes.east.x * eastM,
    y: anchor.y + axes.north.y * northM + axes.east.y * eastM,
    z: anchor.z + axes.north.z * northM + axes.east.z * eastM,
  };
  return ecefDeltaToTilesRender(sub(moved, anchor), lat, lon);
}

function headingYaw(world: World, headingDeg: number): number {
  return world.kind === "tiles3d" ? tilesHeadingToYawRad(headingDeg) : testFieldHeadingToYawRad(headingDeg);
}

function bodyForwardNed(world: World, headingDeg: number): Vec3 {
  const renderQuat = quatFromYaw(headingYaw(world, headingDeg));
  const nedQuat = renderQuatToNedFrd(renderQuat, world.renderBasis);
  return quatRotate(nedQuat, { x: 1, y: 0, z: 0 });
}

describe("world geography matches published NED", () => {
  for (const location of catalog.locations) {
    it(`${location.id}: north and east unit steps map to +N and +E`, () => {
      const world = worldFor(location);
      const northRender = geographicRenderStep(location, world.renderBasis, 1, 0);
      const eastRender = geographicRenderStep(location, world.renderBasis, 0, 1);
      const northNed = renderToNed(northRender, world.renderBasis);
      const eastNed = renderToNed(eastRender, world.renderBasis);

      expect(northNed.x).toBeGreaterThan(0.99);
      expect(Math.abs(northNed.y)).toBeLessThan(0.01);
      expect(Math.abs(northNed.z)).toBeLessThan(0.01);

      expect(eastNed.y).toBeGreaterThan(0.99);
      expect(Math.abs(eastNed.x)).toBeLessThan(0.01);
      expect(Math.abs(eastNed.z)).toBeLessThan(0.01);
    });

    it(`${location.id}: heading 0 points +N and 90 deg yaw right points +E`, () => {
      const world = worldFor(location);
      const north = bodyForwardNed(world, 0);
      const east = bodyForwardNed(world, 90);

      expect(north.x).toBeGreaterThan(0.99);
      expect(Math.abs(north.y)).toBeLessThan(0.01);
      expect(Math.abs(north.z)).toBeLessThan(0.01);

      expect(east.y).toBeGreaterThan(0.99);
      expect(Math.abs(east.x)).toBeLessThan(0.01);
      expect(Math.abs(east.z)).toBeLessThan(0.01);
    });
  }
});
