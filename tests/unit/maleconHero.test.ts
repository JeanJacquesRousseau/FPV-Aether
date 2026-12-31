import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { applyFlightBounds } from "../../src/release/bounds";
import { RELEASE_PROFILE, visibleLocations } from "../../src/release/profile";
import { GeodataWorld } from "../../src/world/geodataWorld";
import { pointInRing, type MaleconHeroData } from "../../src/world/maleconHero";
import { openDataAttributions } from "../../src/world/attributions";
import { decodeTerrainBin, sampleTerrainHeight } from "../../src/world/terrainGrid";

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

describe("Malecón hero acceptance", () => {
  it("M-H01 hides other locations outside the dev catalog", () => {
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    expect(visibleLocations(catalog, false).map((item) => item.id)).toEqual(["puerto-plata"]);
    expect(catalog.locations.some((item) => item.id === "cabarete")).toBe(true);
    expect(catalog.locations.some((item) => item.id === "montreal")).toBe(true);
  });

  it("M-H02 M-H03 M-H05 default promenade spawn", async () => {
    const world = await loadWorld();
    const spawn = world.getSpawnPoints().find((item) => item.id === "pp-malecon-promenade")!;
    expect(RELEASE_PROFILE.defaultSpawnId).toBe("pp-malecon-promenade");
    expect(spawn.yawRad).toBeCloseTo((305 * Math.PI) / 180, 5);
    const terrain = world.getTerrainElevationM(spawn.position.x, spawn.position.y);
    const elevation = 9.5 - spawn.position.z;
    expect(elevation - terrain).toBeGreaterThan(2.0);
    expect(elevation - terrain).toBeLessThan(3.0);
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    expect(pointInRing(spawn.position.x, spawn.position.y, hero.promenade)).toBe(true);
    expect(pointInRing(spawn.position.x, spawn.position.y, hero.road)).toBe(false);
    const sample = world.sampleGround(spawn.position.x, spawn.position.y);
    expect(sample.loaded && sample.water).toBe(false);
    world.unload();
  }, 60_000);

  it("M-H04 slice spawns stay clear of water and inside the playable box", async () => {
    const world = await loadWorld();
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    for (const spawn of RELEASE_PROFILE.spawns) {
      const point = world.getSpawnPoints().find((item) => item.id === spawn.id)!;
      world.setStreamingFocus(point.position, { x: 0, y: 0, z: 0 });
      world.update(new THREE.PerspectiveCamera());
      const sample = world.sampleGround(point.position.x, point.position.y);
      expect(sample.loaded && sample.water).toBe(false);
      expect(point.position.x).toBeGreaterThan(RELEASE_PROFILE.bounds.playable.minNorth);
      expect(point.position.x).toBeLessThan(RELEASE_PROFILE.bounds.playable.maxNorth);
      expect(point.position.y).toBeGreaterThan(RELEASE_PROFILE.bounds.playable.minEast);
      expect(point.position.y).toBeLessThan(RELEASE_PROFILE.bounds.playable.maxEast);
      for (const prop of hero.props) {
        expect(Math.hypot(point.position.x - prop.north, point.position.y - prop.east)).toBeGreaterThan(3);
      }
    }
    world.unload();
  }, 60_000);

  it("M-H06 M-H07 M-H13 terrain source, water agreement, and beach sand", async () => {
    const manifest = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/manifest.json"), "utf8"));
    expect(manifest.terrain.source).toBe("Copernicus DEM GLO-30");
    expect(manifest.terrain.cellM).toBe(5);
    const world = await loadWorld();
    const spawn = world.getSpawnPoints().find((item) => item.id === "pp-malecon-promenade")!;
    let checked = 0;
    for (let dn = -40; dn <= 40; dn += 10) {
      for (let de = -40; de <= 80; de += 10) {
        const north = spawn.position.x + dn;
        const east = spawn.position.y + de;
        world.setStreamingFocus({ x: north, y: east, z: spawn.position.z }, { x: 0, y: 0, z: 0 });
        world.update(new THREE.PerspectiveCamera());
        const sample = world.sampleGround(north, east);
        if (!sample.loaded || sample.down === null) continue;
        const hit = world.queryCollision({ x: north, y: east, z: sample.down - 30 }, { x: 0, y: 0, z: 1 }, 60);
        expect(hit).not.toBeNull();
        expect(hit?.surface === "water").toBe(sample.water);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(20);
    world.unload();
    const beachWorld = await loadWorld();
    const beachPose = beachWorld.respawn("pp-long-beach");
    const sand = beachWorld.sampleGround(beachPose.position.x, beachPose.position.y);
    expect(sand.loaded && sand.material).toBe("sand");
    beachWorld.unload();
  }, 180_000);

  it("M-H09 M-H10 M-H12 seawall, promenade landing, and palm trunk", async () => {
    const world = await loadWorld();
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    const spawn = world.getSpawnPoints().find((item) => item.id === "pp-malecon-promenade")!;
    const sample = world.sampleGround(spawn.position.x, spawn.position.y);
    expect(sample.loaded && sample.material).toBe("concrete");
    const hit = world.queryCollision({ x: spawn.position.x, y: spawn.position.y, z: (sample.loaded ? sample.down : 0) - 8 }, { x: 0, y: 0, z: 1 }, 20);
    expect(hit?.material).toBe("concrete");

    const wallIndex = Math.floor(hero.seawall.length / 2);
    const wall = hero.seawall[wallIndex]!;
    const next = hero.seawall[Math.min(hero.seawall.length - 1, wallIndex + 1)]!;
    const dn = next[0] - wall[0];
    const de = next[1] - wall[1];
    const len = Math.hypot(dn, de) || 1;
    // Seaward normal used by the hero build.
    const sn = de / len;
    const se = -dn / len;
    world.setStreamingFocus({ x: wall[0], y: wall[1], z: 0 }, { x: 0, y: 0, z: 0 });
    world.update(new THREE.PerspectiveCamera());
    const fromSea = world.queryCollision(
      { x: wall[0] + sn * 8, y: wall[1] + se * 8, z: 8.5 },
      { x: -sn, y: -se, z: 0 },
      16,
    );
    expect(fromSea).not.toBeNull();

    const palm = hero.props.find((prop) => prop.kind === "palm")!;
    world.setStreamingFocus({ x: palm.north, y: palm.east, z: 0 }, { x: 0, y: 0, z: 0 });
    world.update(new THREE.PerspectiveCamera());
    const ground = world.getTerrainElevationM(palm.north, palm.east);
    const trunkHit = world.queryCollision({ x: palm.north - 4, y: palm.east, z: 9.5 - ground - 2 }, { x: 1, y: 0, z: 0 }, 8);
    expect(trunkHit).not.toBeNull();
    const crown = world.queryCollision({ x: palm.north - 4, y: palm.east, z: 9.5 - ground - 8 }, { x: 1, y: 0, z: 0 }, 8);
    expect(crown).toBeNull();
    world.unload();
  }, 60_000);

  it("M-H14 M-H15 soft warning and hard hold", () => {
    const soft = applyFlightBounds({ x: -2200, y: 0, z: -10 }, { x: -4, y: 1, z: 0 });
    expect(soft.warning).toBe("Leaving the Malecón area");
    expect(soft.clamped).toBe(false);
    const hard = applyFlightBounds({ x: -2400, y: 0, z: -10 }, { x: -6, y: 2, z: 0 });
    expect(hard.clamped).toBe(true);
    expect(hard.warning).toBe("Map boundary");
    expect(hard.position.x).toBe(RELEASE_PROFILE.bounds.playable.minNorth);
    expect(hard.velocity.x).toBe(0);
    expect(hard.velocity.y).toBe(2);
    const ceiling = applyFlightBounds({ x: 0, y: 0, z: -320 }, { x: 0, y: 0, z: -3 });
    expect(ceiling.clamped).toBe(true);
    expect(ceiling.position.z).toBe(-300);
  });

  it("water depth is about 0 at the coastline and increases offshore", async () => {
    const world = await loadWorld();
    const water = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/water.json"), "utf8")) as {
      shoreline: Array<[number, number]>;
    };
    expect(water.shoreline.length).toBeGreaterThan(10);
    const coast = water.shoreline.find((point) => point[0] > -700 && point[0] < -600 && point[1] > 900 && point[1] < 1000)!;
    const atShore = world.getWaterDepth(coast[0], coast[1]);
    const near = world.getWaterDepth(coast[0] + 40, coast[1]);
    const offshore = world.getWaterDepth(coast[0] + 200, coast[1]);
    expect(atShore).not.toBeNull();
    expect(atShore!).toBeLessThan(0.5);
    expect(near!).toBeGreaterThan(atShore!);
    expect(offshore!).toBeGreaterThan(near!);
    expect(offshore!).toBeGreaterThan(8);
    world.unload();
  }, 60_000);

  it("promenade is concrete and Long Beach is sand", async () => {
    const world = await loadWorld();
    const promenade = world.getSpawnPoints().find((item) => item.id === "pp-malecon-promenade")!;
    const beach = world.getSpawnPoints().find((item) => item.id === "pp-long-beach")!;
    expect(world.getSurfaceMaterial(promenade.position.x, promenade.position.y)).toBe("concrete");
    expect(world.getSurfaceMaterial(beach.position.x, beach.position.y)).toBe("sand");
    const promenadeGround = world.sampleGround(promenade.position.x, promenade.position.y);
    expect(promenadeGround.loaded && promenadeGround.material).toBe("concrete");
    world.respawn("pp-long-beach");
    const beachGround = world.sampleGround(beach.position.x, beach.position.y);
    expect(beachGround.loaded && beachGround.material).toBe("sand");
    world.unload();
  }, 120_000);

  it("M-H21 M-H22 attribution and licence scan", () => {
    const credits = openDataAttributions("puerto-plata")
      .map((item) => (item.type === "text" ? item.text : ""))
      .join(" ");
    expect(credits).toContain("© OpenStreetMap contributors");
    expect(credits).toContain("Copernicus WorldDEM-30");
    const manifest = readFileSync(join(root, "public/maps/puerto-plata/manifest.json"), "utf8");
    for (const banned of ["FABDEM", "OpenAerialMap", "DigitalGlobe", "Maxar", "Esri", "Bing", "Mapbox"]) {
      expect(manifest).not.toContain(banned);
    }
    const grid = decodeTerrainBin(readFileSync(join(root, "public/maps/puerto-plata/terrain.bin")).buffer);
    expect(sampleTerrainHeight(grid, -665.7, 949.3)).not.toBeNull();
  });
});
