import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { visibleLocations } from "../../src/release/profile";
import { GeodataWorld } from "../../src/world/geodataWorld";
import { pointInRing, type MaleconHeroData } from "../../src/world/maleconHero";
import { decodeTerrainBin, sampleTerrainHeight } from "../../src/world/terrainGrid";
import { nedToRender, renderToNed } from "../../src/coords/nedRender";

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

async function stream(world: GeodataWorld, north: number, east: number): Promise<void> {
  world.setStreamingFocus({ x: north, y: east, z: -20 }, { x: 0, y: 0, z: 0 });
  world.update(new THREE.PerspectiveCamera());
  await Promise.resolve();
}

function elevation(down: number): number {
  return 9.5 - down;
}

describe("QA df4ab11 re-review", () => {
  it("F11-10 release menu is exactly promenade, east, and west", () => {
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const release = visibleLocations(catalog, false)[0]!;
    expect(release.defaultSpawnId).toBe("pp-malecon-promenade");
    expect(release.spawns.map((spawn) => spawn.id)).toEqual([
      "pp-malecon-promenade",
      "pp-malecon-east",
      "pp-malecon-west",
    ]);
    const dev = visibleLocations(catalog, true).find((location) => location.id === "puerto-plata")!;
    expect(dev.spawns.map((spawn) => spawn.id)).toEqual([
      "pp-malecon-promenade",
      "pp-malecon-east",
      "pp-malecon-west",
      "pp-fortaleza-approach",
      "pp-puntilla-overlook",
      "pp-long-beach",
    ]);
  });

  it("SL-MAP-02 promenade stays within 2 m of GLO-30", async () => {
    const world = await loadWorld();
    const spawn = world.getSpawnPoints().find((item) => item.id === "pp-malecon-promenade")!;
    await stream(world, spawn.position.x, spawn.position.y);
    const sampled = world.getTerrainElevationM(spawn.position.x, spawn.position.y);
    expect(Math.abs(sampled - 12.5)).toBeLessThan(2);
    expect(Math.abs(sampled - 12.147)).toBeLessThan(2);
    expect(sampled).toBeGreaterThan(10.5);
    const east = world.getSpawnPoints().find((item) => item.id === "pp-malecon-east")!;
    await stream(world, east.position.x, east.position.y);
    expect(Math.abs(world.getTerrainElevationM(east.position.x, east.position.y) - 6.1)).toBeLessThan(2);
    world.unload();
  }, 60_000);

  it("F11-6 fort roof sample matches the downward ray", async () => {
    const world = await loadWorld();
    await stream(world, -6.5, 15.6);
    const sample = world.sampleGround(-6.5, 15.6);
    const hit = world.queryCollision({ x: -6.5, y: 15.6, z: -20 }, { x: 0, y: 0, z: 1 }, 40);
    expect(hit?.surface).toBe("landmark");
    expect(elevation(hit!.point.z)).toBeCloseTo(11.675, 2);
    expect(sample.loaded && sample.surface).toBe("landmark");
    expect(sample.loaded && sample.down !== null ? elevation(sample.down) : NaN).toBeCloseTo(11.675, 2);
    world.unload();
  }, 60_000);

  it("F11-15 seawall rays from 12 seaward points hit the wall", async () => {
    const world = await loadWorld();
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    let misses = 0;
    for (let i = 0; i < 12; i++) {
      const index = Math.floor(((i + 0.5) * (hero.seawall.length - 1)) / 12);
      const wall = hero.seawall[index]!;
      const next = hero.seawall[Math.min(hero.seawall.length - 1, index + 1)]!;
      const dn = next[0] - wall[0];
      const de = next[1] - wall[1];
      const len = Math.hypot(dn, de) || 1;
      const sn = de / len;
      const se = -dn / len;
      const origin = { x: wall[0] + sn * 12, y: wall[1] + se * 12, z: 8.5 };
      await stream(world, origin.x, origin.y);
      const hit = world.queryCollision(origin, { x: -sn, y: -se, z: 0 }, 24);
      if (!hit || hit.distance > 16) misses += 1;
    }
    expect(misses).toBe(0);
    world.unload();
  }, 60_000);

  it("fort wall stops a 45 degree approach", async () => {
    const world = await loadWorld();
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    const fort = hero.landmarks.find((item) => item.kind === "fort")!;
    const ring = fort.ring!;
    let best = { length: Infinity, a: ring[0]!, b: ring[1]! };
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i]!;
      const b = ring[i + 1]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length >= 5 && Math.abs(length - 5.75) < Math.abs(best.length - 5.75)) best = { length, a, b };
    }
    const midN = (best.a[0] + best.b[0]) / 2;
    const midE = (best.a[1] + best.b[1]) / 2;
    const dn = best.b[0] - best.a[0];
    const de = best.b[1] - best.a[1];
    const len = Math.hypot(dn, de) || 1;
    // 45 degrees off the outward normal.
    const nn = de / len;
    const ne = -dn / len;
    const dirN = (nn + dn / len) / Math.SQRT2;
    const dirE = (ne + de / len) / Math.SQRT2;
    const origin = { x: midN - dirN * 8, y: midE - dirE * 8, z: -1 };
    await stream(world, origin.x, origin.y);
    const hit = world.queryCollision(origin, { x: dirN, y: dirE, z: 0 }, 20);
    const straight = world.queryCollision({ x: midN - nn * 8, y: midE - ne * 8, z: -1 }, { x: nn, y: ne, z: 0 }, 20);
    expect(hit, JSON.stringify({ best, origin, hit, straight, midN, midE })).not.toBeNull();
    // QA measured a 45° approach that continued 14.83 m past a 5.75 m edge. The wall must stop the ray near the face.
    expect(hit!.distance).toBeLessThan(10);
    expect(straight?.distance ?? 99).toBeLessThan(10);
    world.unload();
  }, 60_000);

  it("F11-7 water samples stay within 0.1 m of sea level", async () => {
    const world = await loadWorld();
    const spawn = world.getSpawnPoints().find((item) => item.id === "pp-malecon-promenade")!;
    let water = 0;
    let off = 0;
    let max = 0;
    for (let dn = -160; dn <= 160; dn += 5) {
      for (let de = -160; de <= 160; de += 5) {
        const north = spawn.position.x + dn;
        const east = spawn.position.y + de;
        await stream(world, north, east);
        const sample = world.sampleGround(north, east);
        if (!sample.loaded || !sample.water || sample.down === null) continue;
        water += 1;
        const delta = Math.abs(elevation(sample.down));
        if (delta > 0.1) off += 1;
        max = Math.max(max, delta);
      }
    }
    expect(water).toBeGreaterThan(100);
    expect(off).toBe(0);
    expect(max).toBeLessThanOrEqual(0.1);
    world.unload();
  }, 180_000);

  it("F11-8 spawn offset N-30 E-40 agrees and the render mesh matches ground", async () => {
    const world = await loadWorld();
    const spawn = world.getSpawnPoints().find((item) => item.id === "pp-malecon-promenade")!;
    const north = spawn.position.x - 30;
    const east = spawn.position.y - 40;
    await stream(world, north, east);
    const sample = world.sampleGround(north, east);
    const hit = world.queryCollision({ x: north, y: east, z: (sample.loaded && sample.down !== null ? sample.down : 0) - 40 }, { x: 0, y: 0, z: 1 }, 80);
    expect(sample.loaded && sample.down !== null && hit).toBeTruthy();
    expect(Math.abs(hit!.point.z - sample.down!)).toBeLessThan(0.1);

    const visual = world.getRoot();
    visual.updateMatrixWorld(true);
    let checked = 0;
    let heightMiss = 0;
    let tagMiss = 0;
    let maxHeight = 0;
    const examples: unknown[] = [];
    const raycaster = new THREE.Raycaster();
    for (let dn = -50; dn <= 50; dn += 5) {
      for (let de = -50; de <= 50; de += 5) {
        const n = spawn.position.x + dn;
        const e = spawn.position.y + de;
        await stream(world, n, e);
        const ground = world.sampleGround(n, e);
        if (!ground.loaded || ground.down === null) continue;
        raycaster.set(nedToRender({ x: n, y: e, z: ground.down - 40 }), nedToRender({ x: 0, y: 0, z: 1 }).normalize());
        raycaster.far = 80;
        const visualRoot = visual.getObjectByName("geodata-visual") ?? visual;
        visualRoot.updateMatrixWorld(true);
        const hits = raycaster.intersectObject(visualRoot, true).filter((item) => {
          const name = item.object.name;
          return name.startsWith("terrain-") || name.startsWith("water-");
        });
        if (hits.length === 0) continue;
        checked += 1;
        const renderDown = renderToNed(hits[0]!.point).z;
        const expectedDown = ground.water
          ? 9.5
          : ground.surface === "terrain"
            ? ground.down
            : 9.5 - world.getTerrainElevationM(n, e);
        const delta = Math.abs(renderDown - expectedDown);
        maxHeight = Math.max(maxHeight, delta);
        if (delta > 0.1) {
          heightMiss += 1;
          if (examples.length < 6) {
            examples.push({
              n,
              e,
              sample: ground.down,
              surface: ground.surface,
              water: ground.water,
              renderDown,
              name: hits[0]!.object.name,
              delta,
            });
          }
        }
        const renderWater = hits[0]!.object.name.startsWith("water-") || hits[0]!.object.userData.surface === "water";
        if (ground.surface === "terrain" || ground.water) {
          if (renderWater !== ground.water) tagMiss += 1;
        }
      }
    }
    const probe = world.sampleGround(spawn.position.x, spawn.position.y);
    raycaster.set(
      nedToRender({ x: spawn.position.x, y: spawn.position.y, z: (probe.loaded && probe.down !== null ? probe.down : 0) - 40 }),
      nedToRender({ x: 0, y: 0, z: 1 }).normalize(),
    );
    const probeHits = raycaster.intersectObject(world.getRoot().getObjectByName("geodata-visual") ?? world.getRoot(), true)
      .filter((item) => item.object.name.startsWith("terrain-") || item.object.name.startsWith("water-"))
      .slice(0, 3)
      .map((item) => ({ name: item.object.name, down: renderToNed(item.point).z, sample: probe.loaded ? probe.down : null }));
    expect(checked, JSON.stringify(probeHits)).toBeGreaterThan(200);
    expect({ tagMiss, heightMiss }, JSON.stringify({ examples, maxHeight })).toEqual({ tagMiss: 0, heightMiss: 0 });
    expect(maxHeight).toBeLessThanOrEqual(0.1);
    world.unload();
  }, 180_000);

  it("F11-9 no hero prop sits inside a building", () => {
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    const buildings = (JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/buildings.json"), "utf8")) as {
      buildings: Array<{ ring: Array<[number, number]> }>;
    }).buildings;
    const inside = hero.props.filter((prop) => buildings.some((building) => pointInRing(prop.north, prop.east, building.ring)));
    expect(hero.props.length).toBeGreaterThan(300);
    expect(inside).toHaveLength(0);
  }, 60_000);

  it("F11-16 backdrop stays at or below the local surface near the spawn", async () => {
    const world = await loadWorld();
    const spawn = world.getSpawnPoints().find((item) => item.id === "pp-malecon-promenade")!;
    await stream(world, spawn.position.x, spawn.position.y);
    const backdrop = world.getRoot().getObjectByName("malecon-backdrop");
    expect(backdrop).toBeTruthy();
    const grid = decodeTerrainBin(readFileSync(join(root, "public/maps/puerto-plata/terrain.bin")).buffer as ArrayBuffer);
    let above = 0;
    let checked = 0;
    const position = (backdrop as THREE.Mesh).geometry.getAttribute("position");
    for (let i = 0; i < position.count; i++) {
      const north = position.getX(i);
      const east = position.getY(i);
      if (Math.hypot(north - spawn.position.x, east - spawn.position.y) > 250) continue;
      const local = sampleTerrainHeight(grid, north, east);
      if (local === null) continue;
      checked += 1;
      const backdropElev = grid.originElev - position.getZ(i);
      const surface = world.sampleGround(north, east);
      const surfaceElev = surface.loaded && surface.down !== null ? elevation(surface.down) : local;
      if (backdropElev > surfaceElev + 0.1) above += 1;
    }
    expect(checked).toBeGreaterThan(50);
    expect(above).toBe(0);
    world.unload();
  }, 60_000);

  it("F11-17 Credits panel lists Copernicus and the GLO-30 notice", () => {
    const html = readFileSync(join(root, "index.html"), "utf8");
    expect(html).toContain("Copernicus WorldDEM-30");
    expect(html).toContain("do not incur any liability for any use of the Copernicus WorldDEM-30");
    expect(html).toContain("GEBCO");
  });
});
