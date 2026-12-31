import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as THREE from "three";
import { it, vi } from "vitest";
import { parseLocationsCatalog } from "../../../src/data/locationsCatalog";
import { GeodataWorld } from "../../../src/world/geodataWorld";
import { raycastNed } from "../../../src/world/nedCollision";
import { terrainDown } from "../../../src/world/terrainGrid";
const pub = join(process.cwd(), "public");
vi.stubGlobal("fetch", async (url: string) => { const f = join(pub, new URL(String(url)).pathname); return existsSync(f) ? new Response(readFileSync(f)) : new Response("", { status: 404 }); });
const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(pub, "data/locations.json"), "utf8")));
it("matrix", async () => {
  const out: any = {};
  for (const [lid, sid] of [["cabarete","cab-beach"],["puerto-plata","pp-fortaleza-san-felipe"],["montreal","mtl-old-port"]]) {
    const loc = catalog.locations.find((l) => l.id === lid)!;
    const scene = new THREE.Scene();
    const w: any = new GeodataWorld(loc, sid);
    await w.load({ scene, camera: new THREE.PerspectiveCamera(), renderer: {} as any });
    const before = w.getSpawnPoints().find((s: any) => s.id === sid).position.z;
    scene.updateMatrixWorld(true);
    const after = w.getSpawnPoints().find((s: any) => s.id === sid).position.z;
    const sp = w.getSpawnPoints().find((s: any) => s.id === sid).position;
    const td = terrainDown(w.grid, sp.x, sp.y);
    const meshDown = raycastNed(w.collisionRoot, { x: sp.x, y: sp.y, z: td - 100 }, { x: 0, y: 0, z: 1 }, 200);
    const meshUp = raycastNed(w.collisionRoot, { x: sp.x, y: sp.y, z: td + 5 }, { x: 0, y: 0, z: -1 }, 50);
    // count mesh hits from above over 200 random points (terrain must be hit everywhere)
    let hitsFromAbove = 0, hitsFromBelow = 0, n = 0;
    let s = 7; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
    for (let i = 0; i < 200; i++) { const x = sp.x + (r()-0.5)*800, y = sp.y + (r()-0.5)*800; const t = terrainDown(w.grid, x, y); if (t === null) continue; n++;
      if (raycastNed(w.collisionRoot, { x, y, z: t - 50 }, { x: 0, y: 0, z: 1 }, 100)) hitsFromAbove++;
      if (raycastNed(w.collisionRoot, { x, y, z: t + 2 }, { x: 0, y: 0, z: -1 }, 10)) hitsFromBelow++; }
    out[lid + "/" + sid] = { listedAgl: loc.spawns.find((x: any) => x.id === sid)!.aglM, terrainElev: loc.origin.elevationM - td, spawnAglBeforeMatrixUpdate: td - before, spawnAglAfterMatrixUpdate: td - after, meshDown: meshDown?.point.z ?? null, meshUpFromBelow: meshUp?.point.z ?? null, n, meshHitsFromAbove: hitsFromAbove, meshHitsFromBelow: hitsFromBelow };
  }
  writeFileSync(join(mkdtempSync(join(tmpdir(), "pr3-matrix-")), "pr3-matrix.json"), JSON.stringify(out, null, 1));
}, 60_000);
