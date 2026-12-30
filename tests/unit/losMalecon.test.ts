import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { countObstructions } from "../../src/link/linkModel";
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

describe("Malecón LOS fixtures", () => {
  it("blocks a low ray through Fortaleza San Felipe and clears the same line higher up", async () => {
    installPublicFetch();
    const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
    const location = catalog.locations.find((item) => item.id === "puerto-plata")!;
    const world = new GeodataWorld(location, "pp-puntilla-overlook");
    const loaded = await world.load({
      scene: new THREE.Scene(),
      camera: new THREE.PerspectiveCamera(),
      renderer: {} as THREE.WebGLRenderer,
    });
    expect(loaded.ok).toBe(true);
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as {
      seawall: Array<[number, number]>;
      landmarks: Array<{ kind: string; ring?: Array<[number, number]> }>;
    };
    const wallIndex = Math.floor(hero.seawall.length / 2);
    const wall = hero.seawall[wallIndex]!;
    const next = hero.seawall[Math.min(hero.seawall.length - 1, wallIndex + 1)]!;
    const dn = next[0] - wall[0];
    const de = next[1] - wall[1];
    const len = Math.hypot(dn, de) || 1;
    const sn = de / len;
    const se = -dn / len;
    world.setStreamingFocus({ x: wall[0], y: wall[1], z: 0 }, { x: 0, y: 0, z: 0 });
    world.update(new THREE.PerspectiveCamera());

    const pilot = { x: wall[0] + sn * 8, y: wall[1] + se * 8, z: 8.5 };
    const low = { x: wall[0] - sn * 8, y: wall[1] - se * 8, z: 8.5 };
    const highPilot = { ...pilot, z: -40 };
    const high = { x: wall[0] - sn * 8, y: wall[1] - se * 8, z: -40 };
    const blocked = countObstructions(world, pilot, low);
    const clear = countObstructions(world, highPilot, high);
    expect(blocked.hits).toBeGreaterThan(0);
    expect(clear.hits).toBe(0);

    const fort = hero.landmarks.find((item) => item.kind === "fort")!.ring!;
    let best = { length: 0, a: fort[0]!, b: fort[1]! };
    for (let i = 0; i < fort.length - 1; i++) {
      const a = fort[i]!;
      const b = fort[i + 1]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length > best.length) best = { length, a, b };
    }
    const midN = (best.a[0] + best.b[0]) / 2;
    const midE = (best.a[1] + best.b[1]) / 2;
    const fortDn = best.b[0] - best.a[0];
    const fortDe = best.b[1] - best.a[1];
    const fortLen = Math.hypot(fortDn, fortDe) || 1;
    const nn = fortDe / fortLen;
    const ne = -fortDn / fortLen;
    world.setStreamingFocus({ x: midN, y: midE, z: -10 }, { x: 0, y: 0, z: 0 });
    world.update(new THREE.PerspectiveCamera());
    const fortZ = 9.5 - 9.675;
    const fortHit = countObstructions(
      world,
      { x: midN + nn * 20, y: midE + ne * 20, z: fortZ },
      { x: midN - nn * 20, y: midE - ne * 20, z: fortZ },
    );
    expect(fortHit.hits).toBeGreaterThan(0);
  }, 60_000);
});
