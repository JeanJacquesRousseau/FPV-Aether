import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { AetherPhysicsV1Model } from "../../src/physics/aetherPhysicsV1";
import { applyFlightBounds } from "../../src/release/bounds";
import { GeodataWorld } from "../../src/world/geodataWorld";
import type { MaleconHeroData } from "../../src/world/maleconHero";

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

async function loadWorld(spawnId: string): Promise<GeodataWorld> {
  installPublicFetch();
  const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
  const location = catalog.locations.find((item) => item.id === "puerto-plata")!;
  const world = new GeodataWorld(location, spawnId);
  const loaded = await world.load({
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    renderer: {} as THREE.WebGLRenderer,
  });
  expect(loaded.ok).toBe(true);
  return world;
}

async function settle(world: GeodataWorld, north: number, east: number): Promise<void> {
  world.setStreamingFocus({ x: north, y: east, z: 0 }, { x: 0, y: 0, z: 0 });
  world.update(new THREE.PerspectiveCamera());
  await Promise.resolve();
  world.update(new THREE.PerspectiveCamera());
  await Promise.resolve();
}

function seaward(world: GeodataWorld, north: number, east: number): { dn: number; de: number; shoreM: number } {
  let best: { dn: number; de: number; shoreM: number } | null = null;
  for (let deg = 0; deg < 360; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    const dn = Math.cos(rad);
    const de = Math.sin(rad);
    for (let dist = 10; dist <= 280; dist += 5) {
      const sample = world.sampleGround(north + dn * dist, east + de * dist);
      if (sample.loaded && sample.water) {
        if (!best || dist < best.shoreM) best = { dn, de, shoreM: dist };
        break;
      }
    }
  }
  if (!best) throw new Error("no seaward water");
  return best;
}

describe("Malecón sea flight", () => {
  it("flies 300 m offshore from the promenade, then crashes in the water", async () => {
    const aircraft = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8"))).aircraft.find(
      (item) => item.id === "dji-fpv",
    )!;
    for (const spawnId of ["pp-malecon-promenade"]) {
      const world = await loadWorld(spawnId);
      const spawn = world.respawn(spawnId);
      const origin = spawn.position;
      await settle(world, origin.x, origin.y);
      const sea = seaward(world, origin.x, origin.y);
      const left = {
        dn: sea.dn * Math.SQRT1_2 - sea.de * Math.SQRT1_2,
        de: sea.dn * Math.SQRT1_2 + sea.de * Math.SQRT1_2,
        shoreM: sea.shoreM,
      };
      const right = {
        dn: sea.dn * Math.SQRT1_2 + sea.de * Math.SQRT1_2,
        de: -sea.dn * Math.SQRT1_2 + sea.de * Math.SQRT1_2,
        shoreM: sea.shoreM,
      };
      const diagonal = world.sampleGround(origin.x + left.dn * (sea.shoreM + 40), origin.y + left.de * (sea.shoreM + 40)).water
        ? left
        : right;
      const headings = [sea, diagonal];
      const ground = world.getTerrainElevationM(origin.x, origin.y);
      for (const heading of headings) {
        for (const agl of [2, 10, 50]) {
          const model = new AetherPhysicsV1Model();
          const start = { x: origin.x, y: origin.y, z: 9.5 - (ground + agl) };
          model.init(aircraft, { position: start, yawRad: Math.atan2(heading.de, heading.dn) });
          model.setFlightMode("acro");
          let reached = 0;
          let waterAt = 0;
          for (let step = 0; step < 30000; step++) {
            const state = model.getState();
            model.overrideState({
              ...state,
              velocity: { x: heading.dn * 20, y: heading.de * 20, z: 0 },
              armed: true,
              throttle: 0.58,
            });
            if (step % 100 === 0) await settle(world, state.position.x, state.position.y);
            model.step({ throttle: 0.58, roll: 0, pitch: 0, yaw: 0, armed: true, environment: CALM_ENVIRONMENT }, 0.001, world);
            const next = model.getState();
            const bounded = applyFlightBounds(next.position, next.velocity);
            expect(bounded.clamped, `${spawnId} ${agl} boundary`).toBe(false);
            expect(model.getCrashHint()?.startsWith("CRASH") ?? false, `${spawnId} ${agl} ${model.getCrashHint()}`).toBe(false);
            expect(world.isCollisionReady(next.position) || step % 100 !== 0).toBe(true);
            reached = (next.position.x - start.x) * heading.dn + (next.position.y - start.y) * heading.de;
            const sample = world.sampleGround(next.position.x, next.position.y);
            if (sample.water) {
              if (waterAt === 0) waterAt = reached;
              expect(9.5 - next.position.z).toBeGreaterThan(1);
            }
            if (waterAt > 0 && reached >= waterAt + 300) break;
          }
          expect(waterAt, `${spawnId} ${agl} never reached water`).toBeGreaterThan(0);
          expect(reached - waterAt, `${spawnId} ${agl} offshore`).toBeGreaterThanOrEqual(300);

          const overWater = model.getState().position;
          await settle(world, overWater.x, overWater.y);
          const descent = new AetherPhysicsV1Model();
          descent.init(aircraft, { position: { x: overWater.x, y: overWater.y, z: 9.5 - 8 }, yawRad: 0 });
          descent.setFlightMode("acro");
          for (let step = 0; step < 8000 && !(descent.getCrashHint()?.startsWith("CRASH") ?? false); step++) {
            const state = descent.getState();
            descent.overrideState({ ...state, velocity: { x: 0, y: 0, z: 4 }, armed: true, throttle: 0.2 });
            descent.step({ throttle: 0.2, roll: 0, pitch: 0, yaw: 0, armed: true, environment: CALM_ENVIRONMENT }, 0.001, world);
          }
          expect(descent.getCrashHint(), `${spawnId} ${agl} descent from ${9.5 - overWater.z}`).toBe("CRASH: WATER");
        }
      }
      world.unload();
    }
  }, 300_000);

  it("flies 300 m offshore from the fort, then crashes in the water", async () => {
    const aircraft = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8"))).aircraft.find(
      (item) => item.id === "dji-fpv",
    )!;
    const spawnId = "pp-fortaleza-approach";
    const world = await loadWorld(spawnId);
    const spawn = world.respawn(spawnId);
    const origin = spawn.position;
    await settle(world, origin.x, origin.y);
    const sea = seaward(world, origin.x, origin.y);
    const left = {
      dn: sea.dn * Math.SQRT1_2 - sea.de * Math.SQRT1_2,
      de: sea.dn * Math.SQRT1_2 + sea.de * Math.SQRT1_2,
      shoreM: sea.shoreM,
    };
    const right = {
      dn: sea.dn * Math.SQRT1_2 + sea.de * Math.SQRT1_2,
      de: -sea.dn * Math.SQRT1_2 + sea.de * Math.SQRT1_2,
      shoreM: sea.shoreM,
    };
    const diagonal = world.sampleGround(origin.x + left.dn * (sea.shoreM + 40), origin.y + left.de * (sea.shoreM + 40)).water
      ? left
      : right;
    const ground = world.getTerrainElevationM(origin.x, origin.y);
    for (const heading of [sea, diagonal]) {
      for (const agl of [2, 10, 50]) {
        const model = new AetherPhysicsV1Model();
        const start = { x: origin.x, y: origin.y, z: 9.5 - (ground + agl) };
        model.init(aircraft, { position: start, yawRad: Math.atan2(heading.de, heading.dn) });
        model.setFlightMode("acro");
        let reached = 0;
        let waterAt = 0;
        for (let step = 0; step < 30000; step++) {
          const state = model.getState();
          model.overrideState({
            ...state,
            velocity: { x: heading.dn * 20, y: heading.de * 20, z: 0 },
            armed: true,
            throttle: 0.58,
          });
          if (step % 100 === 0) await settle(world, state.position.x, state.position.y);
          model.step({ throttle: 0.58, roll: 0, pitch: 0, yaw: 0, armed: true, environment: CALM_ENVIRONMENT }, 0.001, world);
          const next = model.getState();
          const bounded = applyFlightBounds(next.position, next.velocity);
          expect(bounded.clamped, `${spawnId} ${agl} boundary`).toBe(false);
          expect(model.getCrashHint()?.startsWith("CRASH") ?? false, `${spawnId} ${agl} ${model.getCrashHint()}`).toBe(false);
          reached = (next.position.x - start.x) * heading.dn + (next.position.y - start.y) * heading.de;
          const sample = world.sampleGround(next.position.x, next.position.y);
          if (sample.water) {
            if (waterAt === 0) waterAt = reached;
            expect(9.5 - next.position.z).toBeGreaterThan(1);
          }
          if (waterAt > 0 && reached >= waterAt + 300) break;
        }
        expect(waterAt, `${spawnId} ${agl} never reached water`).toBeGreaterThan(0);
        expect(reached - waterAt, `${spawnId} ${agl} offshore`).toBeGreaterThanOrEqual(300);
        const overWater = model.getState().position;
        await settle(world, overWater.x, overWater.y);
        const descent = new AetherPhysicsV1Model();
        descent.init(aircraft, { position: { x: overWater.x, y: overWater.y, z: 9.5 - 8 }, yawRad: 0 });
        descent.setFlightMode("acro");
        for (let step = 0; step < 8000 && !(descent.getCrashHint()?.startsWith("CRASH") ?? false); step++) {
          const state = descent.getState();
          descent.overrideState({ ...state, velocity: { x: 0, y: 0, z: 4 }, armed: true, throttle: 0.2 });
          descent.step({ throttle: 0.2, roll: 0, pitch: 0, yaw: 0, armed: true, environment: CALM_ENVIRONMENT }, 0.001, world);
        }
        expect(descent.getCrashHint()).toBe("CRASH: WATER");
      }
    }
    world.unload();
  }, 300_000);

  it("lets a drone pass above the seawall rail and stops one below it", async () => {
    const world = await loadWorld("pp-malecon-promenade");
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    const spawn = world.respawn("pp-malecon-promenade");
    await settle(world, spawn.position.x, spawn.position.y);
    const sea = seaward(world, spawn.position.x, spawn.position.y);
    const wall = hero.seawall.reduce((best, point) => {
      const dist = Math.hypot(point[0] - spawn.position.x, point[1] - spawn.position.y);
      return dist < best.dist ? { point, dist } : best;
    }, { point: hero.seawall[0]!, dist: Infinity });
    const ground = world.getTerrainElevationM(wall.point[0], wall.point[1]);
    const inland = { x: wall.point[0] - sea.dn * 2, y: wall.point[1] - sea.de * 2 };
    const low = world.queryCollision(
      { x: inland.x, y: inland.y, z: 9.5 - (ground + 0.6) },
      { x: sea.dn, y: sea.de, z: 0 },
      6,
    );
    const high = world.queryCollision(
      { x: inland.x, y: inland.y, z: 9.5 - (ground + 2) },
      { x: sea.dn, y: sea.de, z: 0 },
      6,
    );
    expect(low?.surface).toBe("landmark");
    expect(high?.surface === "landmark").toBe(false);
    world.unload();
  }, 120_000);

  it("keeps the sea open 1.5 km offshore", async () => {
    const world = await loadWorld("pp-malecon-promenade");
    const spawn = world.respawn("pp-malecon-promenade");
    await settle(world, spawn.position.x, spawn.position.y);
    const sea = seaward(world, spawn.position.x, spawn.position.y);
    const north = spawn.position.x + sea.dn * (sea.shoreM + 1500);
    const east = spawn.position.y + sea.de * (sea.shoreM + 1500);
    await settle(world, north, east);
    const sample = world.sampleGround(north, east);
    expect(sample.loaded && sample.water).toBe(true);
    expect(world.isCollisionReady({ x: north, y: east, z: -20 })).toBe(true);
    const bounded = applyFlightBounds({ x: north, y: east, z: -20 }, { x: sea.dn * 10, y: sea.de * 10, z: 0 });
    expect(bounded.clamped).toBe(false);
    world.unload();
  }, 120_000);
});
