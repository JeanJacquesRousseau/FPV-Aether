import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { geoToNed } from "../../src/coords/geo";
import { GeodataWorld } from "../../src/world/geodataWorld";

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

async function stream(world: GeodataWorld, north: number, east: number): Promise<void> {
  world.setStreamingFocus({ x: north, y: east, z: -20 }, { x: 0, y: 0, z: 0 });
  world.update(new THREE.PerspectiveCamera());
  await Promise.resolve();
  await Promise.resolve();
}

describe("Malecón ground and collision agreement", () => {
  it("SL-MAP-03 sampleGround and the downward collision ray agree on terrain within 0.10 m and on water tags", async () => {
    installPublicFetch();
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = catalog.locations.find((item) => item.id === "puerto-plata")!;
    const world = new GeodataWorld(location, "pp-malecon");
    const loaded = await world.load({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      renderer: {} as THREE.WebGLRenderer,
    });
    expect(loaded.ok).toBe(true);
    const spawn = world.getSpawnPoints().find((item) => item.id === "pp-malecon")!;
    const n0 = spawn.position.x;
    const e0 = spawn.position.y;

    let checked = 0;
    let roofHits = 0;
    const heightMismatch: Array<Record<string, unknown>> = [];
    const tagMismatch: Array<Record<string, unknown>> = [];

    for (let dn = -400; dn <= 400; dn += 10) {
      for (let de = -400; de <= 400; de += 10) {
        const north = n0 + dn;
        const east = e0 + de;
        if (dn === -400 || de === -400 || !world.sampleGround(north, east).loaded) await stream(world, north, east);
        const sample = world.sampleGround(north, east);
        if (!sample.loaded || sample.down === null) continue;
        const hit = world.queryCollision({ x: north, y: east, z: sample.down - 40 }, { x: 0, y: 0, z: 1 }, 80);
        if (!hit) {
          heightMismatch.push({ north, east, reason: "no collision hit", sampleSurface: sample.surface });
          continue;
        }
        if (hit.surface === "building" || hit.surface === "landmark" || sample.surface === "building" || sample.surface === "landmark") {
          roofHits += 1;
          continue;
        }
        checked += 1;
        if (Math.abs(hit.point.z - sample.down) > 0.1) {
          heightMismatch.push({
            north,
            east,
            sample: sample.down,
            ray: hit.point.z,
            delta: hit.point.z - sample.down,
            sampleSurface: sample.surface,
            raySurface: hit.surface,
          });
        }
        const rayWater = hit.surface === "water";
        if (rayWater !== sample.water) {
          tagMismatch.push({ north, east, sampleWater: sample.water, raySurface: hit.surface, sampleSurface: sample.surface });
        }
      }
    }

    const promenade = geoToNed(
      { lat: location.origin.lat!, lon: location.origin.lon!, elevationM: location.origin.elevationM },
      { lat: 19.79810309, lon: -70.68682372 },
      location.origin.elevationM,
    );
    await stream(world, promenade.x, promenade.y);
    const promenadeSample = world.sampleGround(promenade.x, promenade.y);
    const promenadeHit =
      promenadeSample.loaded && promenadeSample.down !== null
        ? world.queryCollision({ x: promenade.x, y: promenade.y, z: promenadeSample.down - 40 }, { x: 0, y: 0, z: 1 }, 80)
        : null;

    console.log(
      JSON.stringify({
        checked,
        roofHits,
        heightMismatch: heightMismatch.length,
        tagMismatch: tagMismatch.length,
        heightExamples: heightMismatch.slice(0, 5),
        tagExamples: tagMismatch.slice(0, 5),
        promenade: {
          north: promenade.x,
          east: promenade.y,
          sample: promenadeSample,
          hit: promenadeHit,
          delta:
            promenadeHit && promenadeSample.loaded && promenadeSample.down !== null
              ? promenadeHit.point.z - promenadeSample.down
              : null,
        },
      }),
    );

    world.unload();
    expect(checked).toBeGreaterThan(1000);
    expect(heightMismatch.slice(0, 8)).toEqual([]);
    expect(tagMismatch.slice(0, 8)).toEqual([]);
    expect(heightMismatch).toHaveLength(0);
    expect(tagMismatch).toHaveLength(0);
  }, 120_000);

  it("keeps the west backdrop strip render within 0.35 m of collision", async () => {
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
    await stream(world, -200, -1700);
    world.getRoot().updateMatrixWorld(true);
    const { nedToRender, renderToNed } = await import("../../src/coords/nedRender");
    const misses: unknown[] = [];
    for (const [north, east] of [
      [-200, -1700],
      [-200, -1600],
      [-200, -1540],
      [-520, -1700],
    ] as Array<[number, number]>) {
      const sample = world.sampleGround(north, east);
      expect(sample.loaded && sample.down !== null).toBe(true);
      const raycaster = new THREE.Raycaster();
      raycaster.set(nedToRender({ x: north, y: east, z: -80 }), nedToRender({ x: 0, y: 0, z: 1 }).normalize());
      raycaster.far = 200;
      const hit = raycaster.intersectObject(world.getRoot(), true).find((item) => {
        let visible = true;
        let current: THREE.Object3D | null = item.object;
        while (current) {
          if (!current.visible) {
            visible = false;
            break;
          }
          current = current.parent;
        }
        return visible && (item.object.name === "malecon-backdrop" || item.object.userData.surface === "terrain");
      });
      const rendered = hit ? 9.5 - renderToNed(hit.point).z : null;
      const collision = 9.5 - sample.down!;
      if (rendered === null || Math.abs(rendered - collision) > 0.35) {
        misses.push({ north, east, rendered, collision });
      }
    }
    expect(misses).toEqual([]);
    world.unload();
  }, 120_000);
});
