import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { GeodataWorld } from "../../src/world/geodataWorld";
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

describe("Malecón art placement", () => {
  it("keeps building and landmark bases within 1 m of the ground", async () => {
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
    const spawn = world.getSpawnPoints().find((item) => item.id === "pp-malecon-promenade")!;
    world.setStreamingFocus(spawn.position, { x: 0, y: 0, z: 0 });
    world.update(new THREE.PerspectiveCamera());
    world.getRoot().updateMatrixWorld(true);
    const misses: unknown[] = [];
    world.getRoot().traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const landmark = mesh.name.startsWith("landmark-") || mesh.name.startsWith("art-fortaleza") || mesh.name.startsWith("art-lighthouse");
      if (!mesh.name.startsWith("buildings-") && !landmark) return;
      const position = mesh.geometry.getAttribute("position");
      if (!position) return;
      const bases = new Map<string, { north: number; east: number; elev: number }>();
      for (let i = 0; i < position.count; i++) {
        const north = position.getX(i);
        const east = position.getY(i);
        const elev = 9.5 - position.getZ(i);
        const key = `${north.toFixed(1)},${east.toFixed(1)}`;
        const prev = bases.get(key);
        if (!prev || elev < prev.elev) bases.set(key, { north, east, elev });
      }
      for (const base of bases.values()) {
        const ground = world.getTerrainElevationM(base.north, base.east);
        if (base.elev - ground > 1) misses.push({ name: mesh.name, base: base.elev, ground, north: base.north, east: base.east });
      }
    });
    expect(misses.slice(0, 8)).toEqual([]);
    world.unload();
  }, 60_000);

  it("places every rendered palm upright, on land, and outside the water index", async () => {
    installPublicFetch();
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = catalog.locations.find((item) => item.id === "puerto-plata")!;
    const world = new GeodataWorld(location, "pp-malecon-promenade");
    await world.load({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      renderer: {} as THREE.WebGLRenderer,
    });
    const water = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/water.json"), "utf8")) as { polygons: WaterPolygon[] };
    const index = new WaterPolygonIndex(
      water.polygons.map((poly) => ({ outer: waterOuterRing(poly), inners: poly.inners ?? [], ring: waterOuterRing(poly) })),
    );
    const palms = world.getRoot().getObjectByName("art-palms");
    expect(palms).toBeTruthy();
    const placed = (palms!.userData.palms as Array<{ north: number; east: number }>) ?? [];
    expect(placed.length).toBeGreaterThan(50);
    const wet = placed.filter((palm) => index.contains(palm.north, palm.east));
    const low = placed.filter((palm) => world.getTerrainElevationM(palm.north, palm.east) <= 0.6);
    expect(wet).toEqual([]);
    expect(low).toEqual([]);
    const trunks = palms!.children.find((child) => (child as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh;
    const matrix = new THREE.Matrix4();
    const axis = new THREE.Vector3();
    trunks.getMatrixAt(0, matrix);
    axis.set(0, 0, 1).transformDirection(matrix);
    expect(Math.abs(axis.z)).toBeGreaterThan(0.75);
    world.unload();
  }, 60_000);

  it("keeps landmark meshes out of the water index", async () => {
    installPublicFetch();
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = catalog.locations.find((item) => item.id === "puerto-plata")!;
    const world = new GeodataWorld(location, "pp-malecon-promenade");
    await world.load({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      renderer: {} as THREE.WebGLRenderer,
    });
    const water = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/water.json"), "utf8")) as { polygons: WaterPolygon[] };
    const index = new WaterPolygonIndex(
      water.polygons.map((poly) => ({ outer: waterOuterRing(poly), inners: poly.inners ?? [], ring: waterOuterRing(poly) })),
    );
    world.getRoot().updateMatrixWorld(true);
    const toNed = world.getRoot().matrixWorld.clone().invert();
    const wet: unknown[] = [];
    const names = ["art-fortaleza", "art-lighthouse", "art-amphitheatre", "art-luperon"];
    for (const name of names) {
      const rootObject = world.getRoot().getObjectByName(name);
      expect(rootObject, name).toBeTruthy();
      rootObject!.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh) return;
        const position = mesh.geometry.getAttribute("position");
        if (!position) return;
        const point = new THREE.Vector3();
        for (let i = 0; i < position.count; i++) {
          point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(toNed);
          if (index.contains(point.x, point.y)) wet.push({ name, north: point.x, east: point.y });
        }
      });
    }
    expect(wet.slice(0, 8)).toEqual([]);
    world.unload();
  }, 60_000);
});
