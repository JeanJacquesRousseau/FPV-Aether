import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { AetherPhysicsV1Model } from "../../src/physics/aetherPhysicsV1";
import { GeodataWorld } from "../../src/world/geodataWorld";
import { decodeBackdrop, SEAWALL_RAIL_TOP_M, type MaleconHeroData } from "../../src/world/maleconHero";
import { sampleTerrainHeight } from "../../src/world/terrainGrid";
import { WaterPolygonIndex, waterOuterRing, type WaterPolygon } from "../../src/world/waterMask";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function installPublicFetch(): void {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "").replace(/^\//, "");
    try {
      return new Response(readFileSync(join(root, "public", path)), { status: 200 });
    } catch {
      return new Response("missing", { status: 404 });
    }
  }) as typeof fetch;
}

async function loadWorld(): Promise<GeodataWorld> {
  installPublicFetch();
  const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
  const location = catalog.locations.find((item) => item.id === "puerto-plata")!;
  const world = new GeodataWorld(location, "pp-malecon-promenade");
  const loaded = await world.load({
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    renderer: {} as THREE.WebGLRenderer,
  });
  expect(loaded.ok).toBe(true);
  return world;
}

function distanceToLine(north: number, east: number, line: Array<[number, number]>): number {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const dn = b[0] - a[0];
    const de = b[1] - a[1];
    const len2 = dn * dn + de * de || 1;
    const t = Math.max(0, Math.min(1, ((north - a[0]) * dn + (east - a[1]) * de) / len2));
    best = Math.min(best, Math.hypot(north - (a[0] + dn * t), east - (a[1] + de * t)));
  }
  return best;
}

describe("Malecón spawn and seawall agreement", () => {
  it("rests each release spawn on the promenade, inland of the seawall", async () => {
    const world = await loadWorld();
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    const ids = ["pp-malecon-promenade", "pp-malecon-east", "pp-malecon-west"];
    for (const id of ids) {
      const spawn = world.getSpawnPoints().find((item) => item.id === id)!;
      world.setStreamingFocus(spawn.position, { x: 0, y: 0, z: 0 });
      world.update(new THREE.PerspectiveCamera());
      expect(distanceToLine(spawn.position.x, spawn.position.y, hero.seawall)).toBeGreaterThanOrEqual(2);
      const terrain = world.getTerrainElevationM(spawn.position.x, spawn.position.y);
      const hit = world.queryCollision(
        { x: spawn.position.x, y: spawn.position.y, z: spawn.position.z - 40 },
        { x: 0, y: 0, z: 1 },
        80,
      );
      expect(hit).toBeTruthy();
      const restElevation = 9.5 - hit!.point.z;
      const promenade = terrain + 0.08;
      expect(Math.abs(restElevation - promenade)).toBeLessThanOrEqual(0.3);
      expect(hit!.surface).not.toBe("landmark");
      const aircraft = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8"))).aircraft.find(
        (item) => item.id === "dji-fpv",
      )!;
      const model = new AetherPhysicsV1Model();
      model.init(aircraft, {
        position: { x: spawn.position.x, y: spawn.position.y, z: hit!.point.z - 0.15 },
        yawRad: spawn.yawRad,
      });
      for (let step = 0; step < 1500; step++) {
        world.setStreamingFocus(model.getState().position, model.getState().velocity);
        world.update(new THREE.PerspectiveCamera());
        model.step({ throttle: 0, roll: 0, pitch: 0, yaw: 0, armed: false, environment: CALM_ENVIRONMENT }, 0.001, world);
      }
      const settled = 9.5 - model.getState().position.z;
      expect(Math.abs(settled - promenade)).toBeLessThanOrEqual(0.3);
      expect(Math.hypot(model.getState().velocity.x, model.getState().velocity.y, model.getState().velocity.z)).toBeLessThan(0.2);
    }
    world.unload();
  }, 180_000);

  it("keeps each release spawn level within 0.5 degrees across a 1 m pad", async () => {
    const world = await loadWorld();
    const ids = ["pp-malecon-promenade", "pp-malecon-east", "pp-malecon-west"];
    for (const id of ids) {
      const spawn = world.getSpawnPoints().find((item) => item.id === id)!;
      const samples: Array<[number, number]> = [
        [0, 0],
        [0.5, 0],
        [-0.5, 0],
        [0, 0.5],
        [0, -0.5],
      ];
      for (const [dn, de] of samples) {
        const north = spawn.position.x + dn;
        const east = spawn.position.y + de;
        const hN = world.getTerrainElevationM(north + 0.5, east);
        const hS = world.getTerrainElevationM(north - 0.5, east);
        const hE = world.getTerrainElevationM(north, east + 0.5);
        const hW = world.getTerrainElevationM(north, east - 0.5);
        const slopeDeg = (Math.atan(Math.hypot((hN - hS) / 1, (hE - hW) / 1)) * 180) / Math.PI;
        expect(slopeDeg, `${id} at ${dn},${de}`).toBeLessThanOrEqual(0.5);
      }
    }
    world.unload();
  }, 60_000);

  it("keeps the seawall collision face and top on the visible wall", async () => {
    const world = await loadWorld();
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    const misses: unknown[] = [];
    for (let i = 0; i < hero.seawall.length - 1; i++) {
      const a = hero.seawall[i]!;
      const b = hero.seawall[i + 1]!;
      const midN = (a[0] + b[0]) / 2;
      const midE = (a[1] + b[1]) / 2;
      const dn = b[0] - a[0];
      const de = b[1] - a[1];
      const len = Math.hypot(dn, de) || 1;
      const nn = de / len;
      const ne = -dn / len;
      world.setStreamingFocus({ x: midN, y: midE, z: 0 }, { x: 0, y: 0, z: 0 });
      world.update(new THREE.PerspectiveCamera());
      const ground = world.getTerrainElevationM(midN, midE);
      const railTop = ground + SEAWALL_RAIL_TOP_M;
      const sideGround = [-1, 1].map((sign) => world.getTerrainElevationM(midN + nn * sign * 6, midE + ne * sign * 6));
      const sign = sideGround[0]! <= sideGround[1]! ? -1 : 1;
      const originGround = world.getTerrainElevationM(midN + nn * sign * 1.4, midE + ne * sign * 1.4);
      const rayElev = Math.min(ground + SEAWALL_RAIL_TOP_M - 0.15, Math.max(ground, originGround) + 0.35);
      const origin = { x: midN + nn * sign * 1.4, y: midE + ne * sign * 1.4, z: 9.5 - rayElev };
      const hit = world.queryCollision(origin, { x: -nn * sign, y: -ne * sign, z: 0 }, 3);
      if (!hit || hit.surface !== "landmark") {
        misses.push({ i, sign, reason: "no wall hit", surface: hit?.surface ?? null });
      } else {
        const face = distanceToLine(hit.point.x, hit.point.y, hero.seawall);
        if (face > 0.3) misses.push({ i, sign, face });
      }
      const topHit = world.queryCollision({ x: midN, y: midE, z: 9.5 - (railTop + 3) }, { x: 0, y: 0, z: 1 }, 6);
      const top = topHit ? 9.5 - topHit.point.z : NaN;
      if (!topHit || Math.abs(top - railTop) > 0.2) misses.push({ i, top, railTop });
    }
    expect(misses.slice(0, 8)).toEqual([]);
    world.unload();
  }, 120_000);

  it("keeps backdrop triangle interiors at or below the sea", async () => {
    const world = await loadWorld();
    const water = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/water.json"), "utf8")) as { polygons: WaterPolygon[] };
    const index = new WaterPolygonIndex(
      water.polygons.map((poly) => ({ outer: waterOuterRing(poly), inners: poly.inners ?? [], ring: waterOuterRing(poly) })),
    );
    const mesh = world.getRoot().getObjectByName("malecon-backdrop") as THREE.Mesh;
    expect(mesh).toBeTruthy();
    const position = mesh.geometry.getAttribute("position");
    const indexAttr = mesh.geometry.getIndex()!;
    const backdrop = decodeBackdrop(readFileSync(join(root, "public/maps/puerto-plata/terrain-backdrop.bin")).buffer);
    const rises: unknown[] = [];
    for (let i = 0; i < indexAttr.count; i += 3) {
      const corners = [0, 1, 2].map((offset) => {
        const vertex = indexAttr.getX(i + offset);
        return { north: position.getX(vertex), east: position.getY(vertex), elev: 9.5 - position.getZ(vertex) };
      });
      const samples = [];
      for (const u of [0, 0.25, 0.5, 0.75, 1]) {
        for (const v of [0, 0.25, 0.5, 0.75, 1]) {
          if (u + v > 1) continue;
          const w = 1 - u - v;
          samples.push({
            north: corners[0]!.north * w + corners[1]!.north * u + corners[2]!.north * v,
            east: corners[0]!.east * w + corners[1]!.east * u + corners[2]!.east * v,
            elev: corners[0]!.elev * w + corners[1]!.elev * u + corners[2]!.elev * v,
          });
        }
      }
      const landCorner = corners.some((corner) => (sampleTerrainHeight(backdrop, corner.north, corner.east) ?? 0) > 0.5);
      for (const sample of samples) {
        // A shore triangle may slope from land above +0.5 m down to the sea. Fully low
        // water triangles still have to stay at or below the surface.
        if (!landCorner && index.contains(sample.north, sample.east) && sample.elev > 0.1) {
          rises.push(sample);
          if (rises.length > 8) break;
        }
      }
      if (rises.length > 8) break;
    }
    expect(rises).toEqual([]);
    world.unload();
  }, 60_000);

  it("renders land at the previous water-over-land miss", async () => {
    const world = await loadWorld();
    const north = -770.367;
    const east = 1164.917;
    world.setStreamingFocus({ x: north, y: east, z: 0 }, { x: 0, y: 0, z: 0 });
    world.update(new THREE.PerspectiveCamera());
    const sample = world.sampleGround(north, east);
    expect(sample.water).toBe(false);
    world.getRoot().updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    const origin = new THREE.Vector3(east, 40, -north);
    ray.set(origin, new THREE.Vector3(0, -1, 0));
    const hits = ray.intersectObject(world.getRoot(), true).filter((hit) => hit.object.visible);
    const surface = hits.find((hit) => hit.object.userData.surface === "water" || hit.object.userData.surface === "terrain");
    expect(surface?.object.userData.surface).toBe("terrain");
    world.unload();
  }, 60_000);
});
