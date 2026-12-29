import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { GeodataWorld } from "../../src/world/geodataWorld";
import { isOlympicLandmarkChunk, shouldSuppressOlympicOsmBuilding } from "../../src/world/olympicLandmark";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function installPublicFetch(): void {
  if (typeof globalThis.ProgressEvent === "undefined") {
    globalThis.ProgressEvent = class ProgressEvent extends Event {
      readonly lengthComputable: boolean;
      readonly loaded: number;
      readonly total: number;
      constructor(type: string, init: ProgressEventInit = {}) {
        super(type);
        this.lengthComputable = Boolean(init.lengthComputable);
        this.loaded = init.loaded ?? 0;
        this.total = init.total ?? 0;
      }
    } as typeof ProgressEvent;
  }
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const path = url.replace(/^https?:\/\/[^/]+/, "").replace(/^\//, "");
    const file = join(root, "public", path);
    try {
      const body = readFileSync(file);
      const type = path.endsWith(".json") ? "application/json" : "application/octet-stream";
      return new Response(body, { status: 200, headers: { "Content-Type": type } });
    } catch {
      return new Response("missing", { status: 404 });
    }
  }) as typeof fetch;
}

describe("Olympic Stadium landmark", () => {
  it("loads the collision mesh before the stadium spawn chunk is enterable", async () => {
    installPublicFetch();
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = catalog.locations.find((item) => item.id === "mtl-olympic-stadium");
    if (!location) throw new Error("missing olympic location");

    const world = new GeodataWorld(location);
    const spawnGuess = { x: 0, y: 0, z: -190 };
    expect(world.isCollisionReady(spawnGuess, 0.2)).toBe(false);
    expect(isOlympicLandmarkChunk("0_0")).toBe(true);

    const scene = new THREE.Scene();
    const result = await world.load({
      scene,
      camera: new THREE.PerspectiveCamera(),
      renderer: { capabilities: {} } as THREE.WebGLRenderer,
    });
    expect(result.ok).toBe(true);
    expect(world.isLandmarkCollisionReady(), result.fallbackReason ?? "landmark").toBe(true);

    const spawn = world.getSpawnPoints()[0]!;
    expect(spawn.position.x).toBeCloseTo(0, 0);
    expect(spawn.yawRad).toBe(0);
    expect(world.isCollisionReady(spawn.position, 0.2)).toBe(true);

    const collision = world.getRoot().getObjectByName("olympic-stadium-collision");
    const visual = world.getRoot().getObjectByName("olympic-stadium-lod");
    expect(collision).toBeTruthy();
    expect(visual).toBeTruthy();

    const hit = world.queryCollision(
      { x: spawn.position.x, y: spawn.position.y, z: spawn.position.z },
      { x: 0, y: 0, z: 1 },
      250,
    );
    expect(hit).not.toBeNull();
    expect(hit?.surface === "landmark" || hit?.surface === "terrain" || hit?.surface === "building").toBe(true);

    expect(shouldSuppressOlympicOsmBuilding("way/108505523")).toBe(true);
    expect(shouldSuppressOlympicOsmBuilding("way/1")).toBe(false);

    const held = world.clampToLoadedChunks({
      from: spawn.position,
      to: { x: 5000, y: 0, z: spawn.position.z },
      velocity: { x: 40, y: 0, z: 0 },
      radiusM: 0.2,
    });
    expect(held.clamped).toBe(true);
    world.unload();
  });
});
