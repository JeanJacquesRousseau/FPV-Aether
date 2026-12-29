import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as THREE from "three";
import { it, vi } from "vitest";
import { parseLocationsCatalog } from "../../../src/data/locationsCatalog";
import { GeodataWorld } from "../../../src/world/geodataWorld";
import { terrainDown } from "../../../src/world/terrainGrid";
const pub = join(process.cwd(), "public");
vi.stubGlobal("fetch", async (url: string) => { const f = join(pub, new URL(String(url)).pathname); return existsSync(f) ? new Response(readFileSync(f)) : new Response("", { status: 404 }); });
const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(pub, "data/locations.json"), "utf8")));
function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
it("rays", async () => {
  const out: any = {};
  for (const lid of ["puerto-plata", "cabarete", "montreal"]) {
    const loc = catalog.locations.find((l) => l.id === lid)!;
    const w: any = new GeodataWorld(loc);
    await w.load({ scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), renderer: {} as any });
    const sp = w.getSpawnPoints().find((s: any) => s.id === loc.defaultSpawnId);
    const r = rng(42); let n = 0, ok = 0, miss = 0, above = 0, below = 0; const bad: any[] = [];
    let horizHits = 0;
    for (let i = 0; i < 300; i++) {
      const p = { x: sp.position.x + (r() - 0.5) * 900, y: sp.position.y + (r() - 0.5) * 900 };
      const td = terrainDown(w.grid, p.x, p.y); if (td === null) continue;
      if (!w.isCollisionReady({ x: p.x, y: p.y, z: td - 100 }, 0.2)) continue;
      n++;
      const start = { x: p.x, y: p.y, z: td - 100 };
      const h = w.queryCollision(start, { x: 0, y: 0, z: 1 }, 200);
      if (!h) { miss++; if (bad.length < 5) bad.push({ p, td, hit: null }); continue; }
      const err = h.point.z - td; // negative = hit above terrain
      if (Math.abs(err) < 0.5) ok++; else if (err < -0.5 && err > -15) above++; else { below++; if (bad.length < 8) bad.push({ p, td, hz: h.point.z, surface: h.surface, n: h.normal }); }
      // horizontal at 80 m AGL: should hit nothing in DR towns (buildings <= 12 m)
      const hh = w.queryCollision({ x: p.x, y: p.y, z: td - 80 }, { x: 1, y: 0, z: 0 }, 20);
      if (hh) horizHits++;
    }
    out[lid] = { n, terrainMatch: ok, plausibleBuildingRoof: above, implausible: below, miss, horizHitsAt80mAGL: horizHits, bad };
  }
  writeFileSync(join(mkdtempSync(join(tmpdir(), "pr3-rays-")), "pr3-rays.json"), JSON.stringify(out, null, 1));
});
