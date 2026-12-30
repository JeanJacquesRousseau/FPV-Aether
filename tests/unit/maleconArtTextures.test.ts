import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { disposeGroup } from "../../src/world/geodataWorld";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { GeodataWorld } from "../../src/world/geodataWorld";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function trackedTexture(): { texture: THREE.Texture; disposed: () => boolean } {
  const texture = new THREE.Texture();
  let disposed = false;
  texture.addEventListener("dispose", () => {
    disposed = true;
  });
  return { texture, disposed: () => disposed };
}

describe("Malecón art textures", () => {
  it("disposes material maps when a world group is released", () => {
    const maps = {
      map: trackedTexture(),
      normalMap: trackedTexture(),
      roughnessMap: trackedTexture(),
      aoMap: trackedTexture(),
      metalnessMap: trackedTexture(),
      emissiveMap: trackedTexture(),
      alphaMap: trackedTexture(),
    };
    const material = new THREE.MeshStandardMaterial({
      map: maps.map.texture,
      normalMap: maps.normalMap.texture,
      roughnessMap: maps.roughnessMap.texture,
      aoMap: maps.aoMap.texture,
      metalnessMap: maps.metalnessMap.texture,
      emissiveMap: maps.emissiveMap.texture,
      alphaMap: maps.alphaMap.texture,
    });
    const group = new THREE.Group();
    group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material));
    disposeGroup(group);
    for (const entry of Object.values(maps)) expect(entry.disposed()).toBe(true);
  });

  it("returns art texture ownership to baseline after a world reload", async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const path = url.replace(/^https?:\/\/[^/]+/, "").replace(/^\//, "");
      try {
        return new Response(readFileSync(join(root, "public", path)), { status: 200 });
      } catch {
        return new Response("missing", { status: 404 });
      }
    }) as typeof fetch;
    globalThis.fetch = fetchImpl;
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = catalog.locations.find((item) => item.id === "puerto-plata")!;

    const load = async () => {
      const world = new GeodataWorld(location, "pp-malecon-promenade");
      const loaded = await world.load({
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(),
        renderer: {} as THREE.WebGLRenderer,
      });
      expect(loaded.ok).toBe(true);
      return world;
    };

    const liveMaps = (world: GeodataWorld) => {
      const textures = new Set<THREE.Texture>();
      world.getRoot().traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const material of materials) {
          const record = material as THREE.Material & { map?: THREE.Texture | null };
          if (record.map) textures.add(record.map);
        }
      });
      return textures.size;
    };

    const first = await load();
    const loadedCount = liveMaps(first);
    first.unload();
    expect(liveMaps(first)).toBe(0);

    const second = await load();
    expect(liveMaps(second)).toBe(loadedCount);
    second.unload();
    expect(liveMaps(second)).toBe(0);
  }, 60_000);
});
