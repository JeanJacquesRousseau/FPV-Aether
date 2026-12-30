import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { CALM_ENVIRONMENT } from "../../src/environment/calm";
import { AetherPhysicsV1Model } from "../../src/physics/aetherPhysicsV1";
import { GeodataWorld } from "../../src/world/geodataWorld";
import { pointInRing, type MaleconHeroData } from "../../src/world/maleconHero";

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

async function loadWorld(): Promise<GeodataWorld> {
  installPublicFetch();
  const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
  const location = catalog.locations.find((item) => item.id === "puerto-plata")!;
  const world = new GeodataWorld(location, "pp-malecon-promenade");
  const loaded = await world.load({
    scene: new THREE.Scene(),
    camera: new THREE.PerspectiveCamera(),
    renderer: {} as THREE.WebGLRenderer,
  });
  expect(loaded.ok).toBe(true);
  return world;
}

function craft() {
  const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
  return catalog.aircraft.find((item) => item.id === "dji-fpv")!;
}

function distanceToRing(north: number, east: number, ring: Array<[number, number]>): number {
  let best = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i]!;
    const b = ring[i + 1]!;
    const dn = b[0] - a[0];
    const de = b[1] - a[1];
    const len2 = dn * dn + de * de || 1;
    const t = Math.max(0, Math.min(1, ((north - a[0]) * dn + (east - a[1]) * de) / len2));
    best = Math.min(best, Math.hypot(north - (a[0] + dn * t), east - (a[1] + de * t)));
  }
  return best;
}

function fly(
  world: GeodataWorld,
  start: { x: number; y: number; z: number },
  dir: { x: number; y: number },
  speed: number,
  steps: number,
): { x: number; y: number; z: number; roofOutside: boolean } {
  const model = new AetherPhysicsV1Model();
  model.init(craft(), { position: start, yawRad: 0 });
  model.setFlightMode("acro");
  const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
  const ring = hero.landmarks.find((item) => item.kind === "fort")!.ring!;
  let roofOutside = false;
  for (let i = 0; i < steps; i++) {
    const state = model.getState();
    model.overrideState({ ...state, velocity: { x: dir.x * speed, y: dir.y * speed, z: 0 }, armed: true, throttle: 0.58 });
    world.setStreamingFocus(state.position, state.velocity);
    world.update(new THREE.PerspectiveCamera());
    model.step({ throttle: 0.58, roll: 0, pitch: 0, yaw: 0, armed: true, environment: CALM_ENVIRONMENT }, 0.001, world);
    const next = model.getState().position;
    if (9.5 - next.z > 11.2 && !pointInRing(next.x, next.y, ring)) roofOutside = true;
  }
  const end = model.getState().position;
  return { x: end.x, y: end.y, z: end.z, roofOutside };
}

describe("fort and seawall trajectories", () => {
  it("stops fort approaches at the wall for 45, 90, and 135 degrees", async () => {
    const world = await loadWorld();
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    const ring = hero.landmarks.find((item) => item.kind === "fort")!.ring!;
    let best = { length: 0, a: ring[0]!, b: ring[1]! };
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i]!;
      const b = ring[i + 1]!;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length > best.length) best = { length, a, b };
    }
    const midN = (best.a[0] + best.b[0]) / 2;
    const midE = (best.a[1] + best.b[1]) / 2;
    const dn = best.b[0] - best.a[0];
    const de = best.b[1] - best.a[1];
    const len = Math.hypot(dn, de) || 1;
    let nn = de / len;
    let ne = -dn / len;
    if (pointInRing(midN + nn * 2, midE + ne * 2, ring)) {
      nn = -nn;
      ne = -ne;
    }
    const failures: unknown[] = [];
    for (const angle of [45, 90, 135]) {
      const rad = ((angle - 90) * Math.PI) / 180;
      const outN = nn * Math.cos(rad) - ne * Math.sin(rad);
      const outE = nn * Math.sin(rad) + ne * Math.cos(rad);
      for (const speed of [5, 20, 40]) {
        const start = { x: midN + outN * 12, y: midE + outE * 12, z: 9.5 - 9.675 };
        world.setStreamingFocus(start, { x: 0, y: 0, z: 0 });
        world.update(new THREE.PerspectiveCamera());
        const steps = Math.ceil((28 / speed) * 1000);
        const end = fly(world, start, { x: -outN, y: -outE }, speed, steps);
        const penetrated = pointInRing(end.x, end.y, ring) && distanceToRing(end.x, end.y, ring) > 0.6;
        if (penetrated || end.roofOutside) {
          failures.push({ angle, speed, end, dist: distanceToRing(end.x, end.y, ring) });
        }
      }
    }
    expect(failures).toEqual([]);
    world.unload();
  }, 180_000);

  it("stops seawall approaches on the segments QA saw crossed", async () => {
    const world = await loadWorld();
    const hero = JSON.parse(readFileSync(join(root, "public/maps/puerto-plata/hero.json"), "utf8")) as MaleconHeroData;
    const failures: unknown[] = [];
    for (const index of [4, 10, 27, 46]) {
      const a = hero.seawall[index]!;
      const b = hero.seawall[Math.min(hero.seawall.length - 1, index + 1)]!;
      const midN = (a[0] + b[0]) / 2;
      const midE = (a[1] + b[1]) / 2;
      const dn = b[0] - a[0];
      const de = b[1] - a[1];
      const len = Math.hypot(dn, de) || 1;
      let sn = de / len;
      let se = -dn / len;
      const waterSide = (sign: number) => {
        for (const dist of [12, 18, 24, 30, 40]) {
          const n = midN + sn * sign * dist;
          const e = midE + se * sign * dist;
          world.setStreamingFocus({ x: n, y: e, z: 8.5 }, { x: 0, y: 0, z: 0 });
          world.update(new THREE.PerspectiveCamera());
          const sample = world.sampleGround(n, e);
          if (sample.loaded && sample.water) return dist;
        }
        return null;
      };
      const plus = waterSide(1);
      const minus = waterSide(-1);
      const sign = plus !== null && (minus === null || plus <= minus) ? 1 : -1;
      const startDist = (sign > 0 ? plus : minus) ?? 16;
      if (sign < 0) {
        sn = -sn;
        se = -se;
      }
      for (const speed of [5, 20, 40]) {
        const start = { x: midN + sn * startDist, y: midE + se * startDist, z: 8.5 };
        world.setStreamingFocus(start, { x: 0, y: 0, z: 0 });
        world.update(new THREE.PerspectiveCamera());
        const steps = Math.ceil(((startDist + 6) / speed) * 1000);
        const end = fly(world, start, { x: -sn, y: -se }, speed, steps);
        const past = (end.x - midN) * -sn + (end.y - midE) * -se;
        if (past > 1.2) failures.push({ index, speed, past, end });
      }
    }
    expect(failures).toEqual([]);
    world.unload();
  }, 180_000);
});
