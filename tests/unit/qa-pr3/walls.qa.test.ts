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
it("walls+roofs", async () => {
  const out: any = {};
  for (const lid of ["montreal", "puerto-plata", "cabarete"]) {
    const loc = catalog.locations.find((l) => l.id === lid)!;
    const scene = new THREE.Scene();
    const w: any = new GeodataWorld(loc);
    await w.load({ scene, camera: new THREE.PerspectiveCamera(), renderer: {} as any });
    scene.updateMatrixWorld(true);
    let walls = 0, wallHits = 0, roofs = 0, roofHits = 0, wallsFromInside = 0;
    for (const b of w.buildings as any[]) {
      if (b.heightM < 5) continue;
      const cn = b.ring.reduce((s: number, p: any) => s + p[0], 0) / b.ring.length, ce = b.ring.reduce((s: number, p: any) => s + p[1], 0) / b.ring.length;
      if (!w.isCollisionReady({ x: cn, y: ce, z: 0 }, 0.2)) continue;
      const td = terrainDown(w.grid, cn, ce); if (td === null) continue;
      // roof: drop from 30 m above roof at centroid
      roofs++;
      const h = w.queryCollision({ x: cn, y: ce, z: td - b.heightM - 30 }, { x: 0, y: 0, z: 1 }, 60);
      if (h && h.point.z < td - b.heightM * 0.5) roofHits++;
      // wall: from 60 m north of centroid fly south at half height
      walls++;
      const hw = w.queryCollision({ x: cn + 60, y: ce, z: td - b.heightM / 2 }, { x: -1, y: 0, z: 0 }, 60);
      if (hw) wallHits++;
      if (roofs >= 150) break;
    }
    out[lid] = { roofs, roofHits, walls, wallHits };
  }
  writeFileSync(join(mkdtempSync(join(tmpdir(), "pr3-walls-")), "pr3-walls.json"), JSON.stringify(out));
});
