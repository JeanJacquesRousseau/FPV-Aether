import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as THREE from "three";
import { describe, expect, it, beforeAll, vi } from "vitest";
import { parseLocationsCatalog, resolveSpawn } from "../../../src/data/locationsCatalog";
import { geoToNed, headingDegToYawRad } from "../../../src/coords/geo";
import { GeodataWorld } from "../../../src/world/geodataWorld";

const root = process.cwd();
const pub = join(root, "public");
const results: Record<string, unknown> = {};

beforeAll(() => {
  vi.stubGlobal("fetch", async (url: string) => {
    const p = new URL(String(url)).pathname;
    const f = join(pub, decodeURIComponent(p));
    if (!existsSync(f)) return new Response("nf", { status: 404 });
    const buf = readFileSync(f);
    return new Response(buf, { status: 200 });
  });
});

const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(pub, "data/locations.json"), "utf8")));
const ctx = () => ({ scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), renderer: {} as any });

describe("QA PR3 maps", () => {
  it("M-31 NED frame", () => {
    const o = { lat: 45.5, lon: -73.55, elevationM: 30 };
    const z = geoToNed(o, { lat: 45.5, lon: -73.55 }, 30);
    const up = geoToNed(o, { lat: 45.5, lon: -73.55 }, 40);
    const n = geoToNed(o, { lat: 45.501, lon: -73.55 }, 30);
    const e = geoToNed(o, { lat: 45.5, lon: -73.549 }, 30);
    results["M-31"] = { origin: z, up10: up, north: n, east: e, h0: headingDegToYawRad(0), h90: headingDegToYawRad(90) };
    expect(Math.abs(z.x) + Math.abs(z.y) + Math.abs(z.z)).toBeLessThan(1e-6);
    expect(up.z).toBeCloseTo(-10, 2);
    expect(n.x).toBeGreaterThan(100); expect(Math.abs(n.y)).toBeLessThan(0.5);
    expect(e.y).toBeGreaterThan(70); expect(Math.abs(e.x)).toBeLessThan(0.5);
    expect(headingDegToYawRad(90)).toBeCloseTo(Math.PI / 2, 6);
  });

  for (const loc of catalog.locations.filter((l) => l.kind === "geodata")) {
    for (const spawn of loc.spawns) {
      it(`M-01..M-04 M-12 ${loc.id}/${spawn.id}`, async () => {
        const w = new GeodataWorld(loc, spawn.id);
        // capture the spawn the load path computes before chunks exist
        const preSpawn = (w as any).spawnNed ? null : null;
        const res = await w.load(ctx());
        const r: any = { ok: res.ok, fallback: res.fallbackReason, attributions: res.attributions };
        if (res.ok) {
          const sp = w.getSpawnPoints().find((s) => s.id === spawn.id)!;
          const g = w.sampleGround(sp.position.x, sp.position.y);
          const origin = loc.origin.elevationM;
          r.spawnNed = sp.position;
          r.groundSample = g;
          r.groundElevM = g.down === null ? null : origin - g.down;
          r.listedTerrainElevM = spawn.terrainElevationM;
          r.terrainErrM = g.down === null ? null : Math.abs(origin - g.down - (spawn.terrainElevationM ?? 0));
          r.aglActual = g.down === null ? null : g.down - sp.position.z;
          r.aglListed = spawn.aglM;
          r.yaw = sp.yawRad; r.yawExpected = headingDegToYawRad(spawn.headingDeg);
          // Initial load spawn path: ground from listed elevation, before chunks
          const local = w.geoToLocal(spawn.lat!, spawn.lon!, spawn.terrainElevationM ?? origin);
          r.initialSpawnZ = local.z - spawn.aglM;
          r.initialAglVsActualGround = g.down === null ? null : g.down - r.initialSpawnZ;
          // M-12 ground vs downward ray
          const hit = w.queryCollision({ x: sp.position.x, y: sp.position.y, z: sp.position.z }, { x: 0, y: 0, z: 1 }, 2000);
          r.rayDownZ = hit?.point.z ?? null; r.raySurface = hit?.surface ?? null;
          r.groundVsRay = hit && g.down !== null ? Math.abs(hit.point.z - g.down) : null;
          // clearance: horizontal rays at spawn height within 5 m
          let minClear = Infinity;
          for (let a = 0; a < 16; a++) {
            const d = { x: Math.cos((a * Math.PI) / 8), y: Math.sin((a * Math.PI) / 8), z: 0 };
            const h = w.queryCollision(sp.position, d, 5);
            if (h) minClear = Math.min(minClear, h.distance);
          }
          r.horizClear5m = minClear === Infinity ? ">5" : minClear;
          r.landmarkReady = w.isLandmarkCollisionReady();
        }
        results[`${loc.id}/${spawn.id}`] = r;
        expect(res.ok).toBe(true);
      });
    }
  }

  it("water flag sanity", async () => {
    const out: any = {};
    for (const id of ["puerto-plata", "cabarete", "montreal"]) {
      const loc = catalog.locations.find((l) => l.id === id)!;
      const w = new GeodataWorld(loc);
      await w.load(ctx());
      const sp = w.getSpawnPoints().find((s) => s.id === loc.defaultSpawnId)!;
      out[id] = { spawnSample: w.sampleGround(sp.position.x, sp.position.y), originElev: loc.origin.elevationM };
      // sample 1.5 km north (sea for the DR sites)
      for (const dn of [800, 1500]) out[id]["n" + dn] = w.sampleGround(sp.position.x + dn, sp.position.y);
    }
    results.water = out;
  });

  it("dump", () => { writeFileSync(join(mkdtempSync(join(tmpdir(), "pr3-qamaps-")), "pr3-qamaps.json"), JSON.stringify(results, null, 1)); });
});
