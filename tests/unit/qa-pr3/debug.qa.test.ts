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
it("debug", async () => {
  const out: any = {};
  for (const [lid, sid] of [["cabarete","cab-beach"],["puerto-plata","pp-fortaleza-san-felipe"],["puerto-plata","pp-pico-isabel-de-torres"]]) {
    const loc = catalog.locations.find((l) => l.id === lid)!;
    const w: any = new GeodataWorld(loc, sid);
    await w.load({ scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), renderer: {} as any });
    const sp = w.getSpawnPoints().find((s: any) => s.id === sid);
    const td = terrainDown(w.grid, sp.position.x, sp.position.y);
    const ray = new THREE.Raycaster();
    const hits: any[] = [];
    const h = raycastNed(w.collisionRoot, { x: sp.position.x, y: sp.position.y, z: td - 400 }, { x: 0, y: 0, z: 1 }, 800);
    // list all intersections via raw three in render space
    w.nedRoot.updateMatrixWorld(true);
    const o = new THREE.Vector3(); const d = new THREE.Vector3();
    out[lid + "/" + sid] = { terrainElev: loc.origin.elevationM - td, spawnZ: sp.position.z, nedHit: h, chunks: [...w.loadedChunks], collisionChildren: w.collisionRoot.children.map((c: any) => c.name), nedRootMatrix: w.nedRoot.matrixWorld.elements.map((x: number) => Math.round(x*1000)/1000) };
    // horizontal probes at spawn
    const probes: any[] = [];
    for (let a = 0; a < 16; a++) { const dir = { x: Math.cos(a*Math.PI/8), y: Math.sin(a*Math.PI/8), z: 0 }; const hh = raycastNed(w.collisionRoot, sp.position, dir, 5); if (hh) probes.push({ a, dist: hh.distance, point: hh.point, normal: hh.normal }); }
    out[lid + "/" + sid].probes = probes.slice(0, 4);
    { const { nedToRender } = await import("../../../src/coords/nedRender");
      const rc = new THREE.Raycaster(); rc.set(nedToRender({ x: sp.position.x, y: sp.position.y, z: td - 400 }), nedToRender({x:0,y:0,z:1}).normalize()); rc.far = 800;
      const all = rc.intersectObject(w.collisionRoot, true).slice(0,5).map((x: any) => { const pos = x.object.geometry.attributes.position; const f = x.face; const v = [f.a,f.b,f.c].map((i: number) => [pos.getX(i),pos.getY(i),pos.getZ(i)].map((n: number)=>Math.round(n*10)/10)); return { obj: x.object.name, dist: x.distance, renderPoint: x.point.toArray().map((n: number)=>Math.round(n*10)/10), triNedLocal: v, objMatrix: x.object.matrixWorld.elements.map((n: number)=>Math.round(n*100)/100).join(",") }; });
      out[lid + "/" + sid].rawHits = all; }
    out[lid + "/" + sid].bboxes = w.collisionRoot.children.map((m: any) => { m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox; return m.name + " z[" + b.min.z.toFixed(0) + "," + b.max.z.toFixed(0) + "] n[" + b.min.x.toFixed(0) + "," + b.max.x.toFixed(0) + "] e[" + b.min.y.toFixed(0) + "," + b.max.y.toFixed(0) + "] tris=" + (m.geometry.index.count/3); }).filter((s: string) => s.includes("buildings") || true).slice(0, 40);
    { const m = w.collisionRoot.children.find((c: any) => c.name === "collision-buildings-0_0"); if (m) { const pos = m.geometry.attributes.position; const idx = m.geometry.index; let worst: any = null; for (let t = 0; t < idx.count; t += 3) { const zs = [0,1,2].map(k => pos.getZ(idx.getX(t+k))); const xs=[0,1,2].map(k=>pos.getX(idx.getX(t+k))); const ys=[0,1,2].map(k=>pos.getY(idx.getX(t+k))); const span = Math.max(...xs)-Math.min(...xs) + Math.max(...ys)-Math.min(...ys); if (!worst || span > worst.span) worst = { t, span, xs, ys, zs, idx: [0,1,2].map(k=>idx.getX(t+k)) }; } out[lid + "/" + sid].worstTri = worst; } }
  }
  writeFileSync(join(mkdtempSync(join(tmpdir(), "pr3-debug-")), "pr3-debug.json"), JSON.stringify(out, null, 1));
}, 60_000);
