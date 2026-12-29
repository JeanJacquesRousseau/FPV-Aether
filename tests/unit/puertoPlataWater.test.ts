import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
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

describe("Puerto Plata coastline and sea", () => {
  it("keeps the Malecón and Fortaleza on land and the sea offshore", async () => {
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

    const malecon = world.respawn("pp-malecon");
    const fortaleza = world.respawn("pp-fortaleza-san-felipe");
    const maleconGround = world.sampleGround(malecon.position.x, malecon.position.y);
    const fortGround = world.sampleGround(fortaleza.position.x, fortaleza.position.y);
    expect(maleconGround.loaded && maleconGround.water).toBe(false);
    expect(fortGround.loaded && fortGround.water).toBe(false);

    // Puerto Plata's coast faces north: 120 m north of the Malecón is sea.
    world.setStreamingFocus({ x: malecon.position.x + 120, y: malecon.position.y, z: malecon.position.z }, { x: 0, y: 0, z: 0 });
    world.update(new THREE.PerspectiveCamera());
    await Promise.resolve();
    await Promise.resolve();
    const offshore = world.sampleGround(malecon.position.x + 120, malecon.position.y);
    expect(offshore.loaded).toBe(true);
    expect(offshore.water).toBe(true);
    const hit = world.queryCollision(
      { x: malecon.position.x + 120, y: malecon.position.y, z: (offshore.down ?? 0) - 30 },
      { x: 0, y: 0, z: 1 },
      60,
    );
    expect(hit?.surface).toBe("water");
    expect(hit?.material).toBe("water");
    world.unload();
  }, 20_000);
});
