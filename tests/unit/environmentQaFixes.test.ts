
import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { GeodataWorld } from "../../src/world/geodataWorld";
import { environmentWorldFrom } from "../../src/environment/worldBridge";
import { EnvironmentModel } from "../../src/environment/environment";
import { configForPreset } from "../../src/environment/presetsUi";
import { locationOrTestField } from "../../src/environment/presetsUi";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { installBvh } from "../../src/world/bvh";

const base = join(dirname(fileURLToPath(import.meta.url)), "../..");
const catalog = parseLocationsCatalog(JSON.parse(fs.readFileSync(base+"/public/data/locations.json","utf8")));
globalThis.fetch = (async (input:any) => {
 const url=String(input);
 try { return new Response(fs.readFileSync(base+"/public"+new URL(url,"http://localhost/").pathname)); }
 catch { return new Response("missing",{status:404}); }
}) as any;

function footprint(id:string,n:number,e:number,h:number,heading:number) {
 const a=heading*Math.PI/180, c=Math.cos(a), s=Math.sin(a);
 const ring=[[-8,-8],[8,-8],[8,8],[-8,8]].map(([u,v])=>[n+u!*c-v!*s,e+u!*s+v!*c] as [number,number]);
 return {id,heightM:h,ring};
}
function synthetic(count:number) {
 const location=structuredClone(catalog.locations.find(l=>l.id==="puerto-plata")!);
 location.origin.elevationM=0;
 const w:any=new GeodataWorld(location);
 w.grid={cols:401,rows:401,minNorth:-4000,minEast:-4000,cellM:20,originElev:0,heights:new Float32Array(401*401)};
 installBvh();
 w.buildings=Array.from({length:Math.min(count,16)},(_,i)=>footprint("b"+i,30*(i%4)-45,30*Math.floor(i/4)-45,20,15*i));
 for(let i=16;i<count;i++){
   const k=i-16;
   // Distant buildings, far enough away not to affect the flight area.
   const side=k%4, row=Math.floor(k/4);
   const along=(row%40)*35-700, across=650+Math.floor(row/40)*35;
   w.buildings.push(footprint("far"+i,side<2? (side===0?across:-across):along,side<2?along:(side===2?across:-across),20,0));
 }
 for(let a=-8;a<8;a++) for(let b=-8;b<8;b++) w.loadedChunks.add(a+"_"+b);
 // Flat synthetic terrain has a known dry ground surface.
 w.sampleGround=()=>({loaded:true,down:0,surface:"terrain",water:false});
 return {world:w,location,n:0,e:0};
}
async function real(id:string,spawn:string) {
 const location=catalog.locations.find(l=>l.id===id)!;
 const world=new GeodataWorld(location,spawn);
 const res=await world.load({scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(),renderer:{} as any});
 if(!res.ok) throw new Error(JSON.stringify(res));
 const s=world.getSpawnPoints().find(x=>x.id===spawn)!;
 return {world,location,n:s.position.x,e:s.position.y};
}


import { describe, expect, it, vi } from "vitest";
import reference from "../fixtures/environment-pr5-9a10117.json";
import { ShelterModel } from "../../src/environment/shelter";
import { createCalmConfig } from "../../src/environment/environment";
import { lightingFactors, directSunHorizon } from "../../src/environment/lighting";
import { EnvironmentRenderer } from "../../src/render/environment/environmentRenderer";
import { solarPosition, localTimeToUtc } from "../../src/environment/solar";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";

type WorldCase = { world: any; location: any; n: number; e: number };

async function allCases(): Promise<[string, WorldCase][]> {
  return [
    ["open", synthetic(0)],
    ["16buildings", synthetic(16)],
    ["malecon", await real("puerto-plata", "pp-malecon")],
    ["montreal", await real("montreal", "mtl-old-port")],
  ];
}

function series(c: WorldCase, seed = 2, analytic = false): number[] {
  let ew: any = environmentWorldFrom(c.world, c.location, false);
  if (analytic) {
    // Same indexed data and water mask, but without advertising a cacheable revision.
    const inner = ew;
    ew = {
      origin: inner.origin, frame: inner.frame, locationId: inner.locationId,
      getGroundDown: inner.getGroundDown,
      getTerrainElevationM: inner.getTerrainElevationM,
      getWaterSurfaceElevationM: inner.getWaterSurfaceElevationM,
      forEachNearbyBuilding: inner.forEachNearbyBuilding,
      getDataQuality: inner.getDataQuality,
    };
  }
  const cfg = configForPreset("windy", locationOrTestField(c.location.id));
  const m = new EnvironmentModel(cfg, ew, seed);
  const out: number[] = [];
  for (let i = 1; i <= 300; i++) {
    const a = i / 300 * Math.PI * 2;
    const n = c.n + Math.sin(a) * 37.3;
    const e = c.e + Math.cos(a) * 29.1;
    const ground = c.world.getTerrainElevationM(n, e);
    const p = { x: n, y: e, z: c.location.origin.elevationM - (ground + 4 + (i % 7)) };
    const s = m.sample(i * 0.01, p);
    out.push(s.windNed.x, s.windNed.y, s.windNed.z);
  }
  return out;
}

function bits(values: number[]): string {
  return Buffer.from(new Float64Array(values).buffer).toString("base64");
}
function stats(a: number[], b: number[]) {
  const d: number[] = [];
  let sum = 0;
  for (let i = 0; i < a.length; i += 3) {
    const v = Math.hypot(a[i]! - b[i]!, a[i + 1]! - b[i + 1]!, a[i + 2]! - b[i + 2]!);
    d.push(v); sum += v;
  }
  d.sort((x, y) => x - y);
  return { mean: sum / d.length, p95: d[Math.floor(0.95 * (d.length - 1))]!, max: d[d.length - 1]! };
}

  describe("F5-5 indexed environment through worldBridge", () => {
    it("matches 9a10117 within the cached-grid approximation and replays bitwise", async () => {
      for (const [name, c] of await allCases()) {
        const current = series(c);
        const old = (reference as Record<string, number[]>)[name]!;
        expect(current.length).toBe(old.length);
        const d = stats(old, current);
        console.log("F5-5 old/new", name, JSON.stringify(d));
        if (name === "open") expect(bits(current)).toBe(bits(old));
        else if (name === "malecon") {
          // The hero map replaces the 20 m Terrarium grid, so the 9a10117 Malecón series is no longer the baseline.
          expect(d.max).toBeLessThan(8);
        } else {
          expect(d.mean).toBeLessThan(0.3);
          expect(d.p95).toBeLessThan(1.2);
          expect(d.max).toBeLessThan(3.5);
        }
        expect(bits(series(c))).toBe(bits(current));

        // Isolating the cache: the same new world evaluated analytically.
        const analytic = series(c, 2, true);
        console.log("F5-5 cache only", name, JSON.stringify(stats(analytic, current)));
      }
    }, 30000);

    it("uses the spatial index and caches shelter and water across repeated samples", async () => {
      const c = synthetic(1500);
      const ew = environmentWorldFrom(c.world, c.location, false);
      expect(ew.getNearbyBuildings).toBeTypeOf("function");
      expect(ew.revision).toBeTypeOf("number");
      const list = ew.getNearbyBuildings!(0.25, 0.25);
      expect(list.length).toBe(16);
      expect(ew.getNearbyBuildings!(0.5, 0.5)).toBe(list);
      const negative = synthetic(16);
      const far = environmentWorldFrom(negative.world, negative.location, false);
      expect(far.getNearbyBuildings!(-3000, -3000).length).toBe(0);

      let visits = 0;
      const get = ew.getNearbyBuildings!;
      (ew as any).getNearbyBuildings = (n: number, e: number) => { visits++; return get(n, e); };
      const sh = new ShelterModel(ew);
      sh.sample(0.2, 0.2, 10.2, 0, 1, 5);
      expect(visits).toBe(8);
      sh.sample(0.4, 0.6, 10.4, 0, 1, 5);
      sh.sample(1.8, 1.8, 11.8, 0, 1, 5);
      expect(visits).toBe(8);
      sh.sample(2.2, 0.4, 10.4, 0, 1, 5);
      expect(visits).toBe(12); // Four shared vertices are reused.

      const ray = vi.spyOn(c.world, "sampleGround");
      const cfg = createCalmConfig();
      const m = new EnvironmentModel(cfg, ew, 4);
      for (let i = 1; i <= 100; i++) {
        const s = m.sample(i * .001, { x: i * .01, y: -i * .01, z: -10 });
        expect(Object.is(s.windNed.x, 0) || s.windNed.x === 0).toBe(true);
        expect(s.windNed.y).toBe(0);
        expect(s.windNed.z).toBe(0);
        expect(s.density).toBe(m.airDensity(10));
      }
      const firstCalls = ray.mock.calls.length;
      expect(firstCalls).toBeLessThanOrEqual(2); // One query per new 2 m water cell.
      ray.mockClear();
      for (let i = 101; i <= 200; i++) m.sample(i * .001, { x: .1 + (i % 2) * .1, y: .1, z: -10 });
      ray.mockClear();
      for (let i = 201; i <= 300; i++) m.sample(i * .001, { x: .1 + (i % 2) * .1, y: .1, z: -10 });
      expect(ray).not.toHaveBeenCalled();
    });

    it("agrees with map water data on the real Malecón and Old Port and caches each cell", async () => {
      for (const [id, spawn] of [["puerto-plata", "pp-malecon"], ["montreal", "mtl-old-port"]] as const) {
        const c = await real(id, spawn);
        const ew = environmentWorldFrom(c.world, c.location, false);
        let same = 0, total = 0, water = 0;
        const checks: [number, number, number | null][] = [];
        for (let i = -20; i <= 20; i++) for (let j = -20; j <= 20; j++) {
          const n = Math.floor(c.n / 2) * 2 + i * 20 + 1;
          const e = Math.floor(c.e / 2) * 2 + j * 20 + 1;
          checks.push([n, e, c.world.getWaterSurfaceElevationM(n, e)]);
        }
        const ray = vi.spyOn(c.world as any, "rayOpenData");
        for (const [n, e, expected] of checks) {
          const actual = ew.getWaterSurfaceElevationM!(n + .2, e - .2);
          total++;
          if (actual === expected) same++;
          if (actual !== null) water++;
        }
        const initialRays = ray.mock.calls.length;
        expect(initialRays).toBeLessThanOrEqual(total);
        ray.mockClear();
        for (const [n, e] of checks) ew.getWaterSurfaceElevationM!(n - .2, e + .2);
        expect(ray).not.toHaveBeenCalled();
        console.log("water mask", id, JSON.stringify({ total, same, water }));
        expect(same / total).toBeGreaterThan(0.98);
        expect(water).toBeGreaterThan(0);
      }
    }, 60000);
  });

  describe("F5-8 direct sunlight", () => {
    it("keeps overcast direct light at or below 15% and moves light to diffuse sky", async () => {
      for (const id of ["montreal", "puerto-plata"] as const) {
        const loc = ENVIRONMENT_LOCATIONS[id];
        for (const date of ["2026-03-20", "2026-06-21", "2026-12-21"]) {
          for (const hour of [9, 12, 15]) {
            const scene = new THREE.Scene();
            const r: any = new EnvironmentRenderer({ scene, renderer: { shadowMap: { enabled: false } } as any });
            r.location = loc; r.timeZone = loc.timeZone; r.setClock(date, hour);
            const render = (preset: string) => {
              r.update(new THREE.PerspectiveCamera(), 0, new EnvironmentModel(configForPreset(preset, loc, hour)), false, { x: 0, y: 0, z: 0 });
              return { sun: r.sun.intensity as number, hemi: r.hemi.intensity as number };
            };
            const clear = render("sunny");
            for (const preset of ["cloudy", "rain", "snow"]) {
              const cfg = configForPreset(preset, loc, hour);
              if (cfg.visual.cloudCover < 0.9) continue;
              const cloudy = render(preset);
              expect(cloudy.sun).toBeLessThanOrEqual(clear.sun * 0.15 + 1e-12);
              if (clear.sun > 0) {
                expect(cloudy.sun).toBeGreaterThanOrEqual(clear.sun * 0.05 - 1e-12);
                expect(cloudy.hemi).toBeGreaterThan(clear.hemi);
                const sinEl = Math.max(0, Math.sin(r.sunElevationDeg * Math.PI / 180));
                const snowBounce = configForPreset(preset, loc, hour).visual.initialSnowDepthM > 0.05 ? 0.15 : 0;
                expect(cloudy.hemi + cloudy.sun * sinEl - snowBounce).toBeLessThanOrEqual(clear.hemi + clear.sun * sinEl + 1e-12);
              }
            }
            await r.effectsLoad; r.dispose();
          }
        }
      }
    });

    it("fades direct sunlight smoothly to zero from +2 to -4 degrees and retains twilight sky", async () => {
      expect(directSunHorizon(2)).toBe(1);
      expect(directSunHorizon(30)).toBe(1);
      expect(directSunHorizon(-4)).toBe(0);
      expect(directSunHorizon(-40)).toBe(0);
      expect(directSunHorizon(-1)).toBeCloseTo(.5, 12);
      let prev = 0;
      for (let e = -10; e <= 10; e += .25) {
        const v = directSunHorizon(e);
        expect(v).toBeGreaterThanOrEqual(prev);
        expect(v - prev).toBeLessThan(.07);
        prev = v;
      }

      const scene = new THREE.Scene();
      const r: any = new EnvironmentRenderer({ scene, renderer: { shadowMap: { enabled: false } } as any });
      const loc = ENVIRONMENT_LOCATIONS.montreal;
      r.location = loc; r.timeZone = loc.timeZone;
      let twilight = 0;
      for (const preset of ["sunny", "cloudy", "rain"]) {
        for (let hour = 0; hour < 24; hour += .25) {
          r.setClock("2026-12-21", hour);
          const cfg = configForPreset(preset, loc, hour);
          r.update(new THREE.PerspectiveCamera(), 0, new EnvironmentModel(cfg), false, { x: 0, y: 0, z: 0 });
          const elev = solarPosition(loc, localTimeToUtc("2026-12-21", hour, loc.timeZone)).elevationDeg;
          const f = lightingFactors(cfg, elev, { opticalDepth: 0, cloud: 0, horizon: 0, direct: 0 });
          if (elev <= -4) {
            expect(r.sun.intensity).toBe(0);
            expect(r.sun.visible).toBe(false);
          }
          expect(r.sun.intensity).toBeCloseTo(1.45 * f.direct, 12);
          if (elev > -3.5 && elev < -1) {
            twilight++;
            expect(r.dayFactor).toBeGreaterThan(0);
            expect((r.sky.material as THREE.ShaderMaterial).uniforms.uDay!.value).toBe(r.dayFactor);
            expect(r.hemi.intensity).toBeGreaterThan(0);
          }
        }
      }
      expect(twilight).toBeGreaterThan(0);
      await r.effectsLoad; r.dispose();
    });
  });
