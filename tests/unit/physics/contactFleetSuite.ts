/** v1.3.2 fleet contact regression tests for QA F4-23 (takeoff) and F4-24 (elevated collision-only surface). */
import * as fs from "fs";
import * as path from "path";
import { Simulator } from "../../../src/physics/ref/simulator";
import type { AircraftParams } from "../../../src/physics/ref/aircraft-params.schema";
import { PlaneWorld } from "../../../src/physics/ref/collision";
import type { CollisionQuery } from "../../../src/physics/ref/collision";
import { RaycastCollisionAdapter } from "../../../src/physics/ref/collision-adapter";
import type { RaycastWorld, RayHit, NativeSweepResult } from "../../../src/physics/ref/collision-adapter";
import { v3, qrotate, G } from "../../../src/physics/ref/math";
import type { Vec3 } from "../../../src/physics/ref/math";

const catalog = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data/drone-catalog.json"), "utf8"));
const all: AircraftParams[] = catalog.aircraft;
let pass = 0, fail = 0;
function rec(id: string, name: string, metric: string, ok: boolean) {
  if (ok) pass++; else fail++;
  console.log(id.padEnd(10), "|", name.padEnd(34), "|", metric, "|", ok ? "PASS" : "FAIL");
}
const zero = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };

/** Collision-only horizontal plane at NED down = top. No terrain: getGroundDown is far below and must be ignored. */
export class ElevatedRayPlane implements RaycastWorld {
  constructor(public top = -10) {}
  getGroundDown(): number { return 100; }
  queryCollision(o: Vec3, d: Vec3, max: number): RayHit | null {
    if (o.z > this.top || d.z <= 0) return null;
    const t = (this.top - o.z) / d.z;
    if (t > max) return null;
    return { point: v3(o.x + d.x * t, o.y + d.y * t, this.top), normal: v3(0, 0, -1), distance: t, surface: "building" };
  }
}

/** Put the aircraft on a known surface without a 20 km placement sweep. */
function place(s: Simulator, top: number) {
  const low = Math.max(...s.contactSpheres.filter((c) => c.kind === "ground").map((c) => c.c.z + c.r));
  s.body.s.q = { w: 1, x: 0, y: 0, z: 0 };
  s.body.s.p = v3(0, 0, top - low + 1e-4);
  s.body.s.v = v3(); s.body.s.w = v3();
  s.contact.reset();
}

// P-COL-10: takeoff after >= 1 s settled, ground and elevated surface, default flight mode.
for (const p of all) {
  const results: string[] = [];
  let okAll = true;
  for (const top of [0, -10]) {
    const world: CollisionQuery = PlaneWorld.flat(top, "concrete");
    const s = new Simulator(p, { world, armed: false });
    s.battery.infinite = true;
    place(s, top);
    for (let i = 0; i < Math.round(1.2 / s.dt); i++) s.step(zero);
    const z0 = s.body.s.p.z;
    s.setArmed(true, 0);
    let tPos = NaN, tLift = NaN;
    for (let i = 0; i < Math.round(1.0 / s.dt); i++) {
      s.step({ roll: 0, pitch: 0, yaw: 0, throttle: 1 });
      const thrustUp = qrotate(s.body.s.q, v3(0, 0, -s.motorThrustSum())).z * -1;
      const net = thrustUp + -s.gps.dragForceWorld.z - p.mass.auwKg * G;
      if (isNaN(tPos) && net > 0) tPos = s.time;
      if (isNaN(tLift) && z0 - s.body.s.p.z > 0.001) tLift = s.time;
      if (!isNaN(tLift) && z0 - s.body.s.p.z > 0.05) break;
    }
    const delay = tLift - tPos;
    const ok = Number.isFinite(tPos) && Number.isFinite(tLift) && delay <= 0.050 + 1e-9 && z0 - s.body.s.p.z > 0.05 && s.armed;
    okAll = okAll && ok;
    results.push((top === 0 ? "ground" : "elevated") + " " + (Number.isFinite(delay) ? (delay * 1000).toFixed(0) : "n/a") + " ms" + (s.armed ? "" : " disarmed:" + s.disarmReason));
  }
  rec("P-COL-10", p.id, "lift-off >1 mm after net upward force >0: " + results.join(", ") + " (<= 50 ms)", okAll);
}

// P-COL-11: low-speed drops onto an elevated collision-only plane, 1 kHz and 500 Hz.
for (const p of all) {
  for (const dt of [0.001, 0.002]) {
    let worst = -Infinity, okAll = true;
    const ends: string[] = [];
    for (const speed of [0.3, 0.5, 1.0]) {
      const top = -10;
      const s = new Simulator(p, { dt, world: PlaneWorld.flat(top, "concrete"), armed: false });
      place(s, top);
      const restZ = s.body.s.p.z - 1e-4;
      s.body.s.p.z -= 0.01;
      s.body.s.v = v3(0, 0, speed);
      s.contact.reset();
      let rebound = false;
      for (let i = 0; i < Math.round(1.5 / dt); i++) {
        s.step(zero);
        if (s.body.s.v.z < -1e-4) rebound = true;
        for (const c of s.contactSpheres) {
          if (c.kind !== "ground") continue;
          const w = s.contact.worldCentre(c);
          worst = Math.max(worst, w.z + c.r - top);
        }
      }
      const end = s.body.s.p.z - restZ;
      ends.push(speed.toFixed(1) + "->" + (end * 1000).toFixed(2) + "mm" + (rebound ? "r" : ""));
      okAll = okAll && Number.isFinite(end) && Math.abs(end) <= 0.002;
    }
    okAll = okAll && worst <= 0.002;
    rec("P-COL-11", p.id + " " + Math.round(1 / dt) + "Hz", "final offset " + ends.join(", ") + "; max penetration " + (worst * 1000).toFixed(3) + " mm (<= 2 mm)", okAll);
  }
}

// P-COL-11b: same elevated plane accessed only through the raycast adapter.
{
  const top = -10;
  for (const id of ["iflight-nazgul-evoque-f5-v3", "dji-mini-3"]) {
    const p = all.find((a) => a.id === id)!;
    for (const dt of [0.001, 0.002]) {
      const s = new Simulator(p, { dt, world: new RaycastCollisionAdapter(new ElevatedRayPlane(top)), armed: false });
      place(s, top);
      const restZ = s.body.s.p.z;
      s.body.s.p.z -= 0.01;
      s.body.s.v = v3(0, 0, 0.5);
      s.contact.reset();
      let worst = -Infinity;
      for (let i = 0; i < Math.round(1.0 / dt); i++) { s.step(zero); worst = Math.max(worst, s.body.s.p.z - restZ); }
      rec("P-COL-11b", id + " " + Math.round(1 / dt) + "Hz adapter", "0.5 m/s onto raycast-only plane at 10 m: final offset " + ((s.body.s.p.z - restZ) * 1000).toFixed(2) + " mm, worst " + (worst * 1000).toFixed(2) + " mm", Math.abs(s.body.s.p.z - restZ) <= 0.002 && worst <= 0.002);
    }
  }
}


// P-COL-12: native Maps sweep and material (v1.3.2).
{
  const top = -10;
  class NativeWorld extends ElevatedRayPlane {
    sweeps = 0;
    material: string | null = "snow";
    override queryCollision(o: Vec3, d: Vec3, max: number): RayHit | null {
      const h = super.queryCollision(o, d, max);
      return h ? { ...h, material: this.material } : null;
    }
    sweepCollision(from: Vec3, to: Vec3, radius: number): NativeSweepResult {
      this.sweeps++;
      const s0 = top - from.z - radius, s1 = top - to.z - radius;
      const normal = v3(0, 0, -1);
      const point = (p: Vec3) => v3(p.x, p.y, top);
      if (s0 <= 0) return { hit: true, toi: 0, point: point(from), normal, material: this.material, startedInside: true };
      if (s1 > 0) return { hit: false, toi: 1, point: { ...to }, normal, material: null, startedInside: false };
      const toi = s0 / (s0 - s1);
      return { hit: true, toi, point: point(v3(from.x, from.y, top)), normal, material: this.material, startedInside: false };
    }
  }
  const w = new NativeWorld(top);
  const ad = new RaycastCollisionAdapter(w);
  const sw = ad.sweepSphere(v3(0, 0, top - 0.1), v3(0, 0, top + 0.1), 0.02);
  const inside = ad.sweepSphere(v3(0, 0, top + 0.05), v3(0, 0, top + 0.06), 0.02);
  const q = ad.querySphere(v3(0, 0, top - 0.01), 0.02);
  w.material = "unknown-stuff";
  const unknown = ad.querySphere(v3(0, 0, top - 0.01), 0.02);
  const miss = ad.sweepSphere(v3(0, 0, top - 1), v3(0, 0, top - 0.5), 0.02);
  const legacy = new RaycastCollisionAdapter({
    queryCollision: () => null,
    sweepCollision: () => ({ point: v3(0, 0, top), normal: v3(0, 0, -1), distance: 0.05, surface: "terrain" }),
  }).sweepSphere(v3(0, 0, top - 0.1), v3(0, 0, top), 0.02);
  const fallback = new RaycastCollisionAdapter(new ElevatedRayPlane(top)).sweepSphere(v3(0, 0, top - 0.1), v3(0, 0, top + 0.1), 0.02);
  const ok = !!sw && Math.abs(sw.toi - 0.4) < 1e-9 && sw.material === "snow" && !!inside?.startedInside &&
    Math.abs((inside?.depth ?? 0) - 0.07) < 1e-9 && q?.material === "snow" && unknown?.material === "concrete" &&
    miss === null && !!legacy && Math.abs(legacy.toi - 0.5) < 1e-9 && legacy.material === "grass" && fallback?.material === "concrete";
  rec("P-COL-12", "native sweep adapter", "toi " + sw?.toi.toFixed(2) + ", material " + sw?.material + ", inside depth " + inside?.depth?.toFixed(3) +
    " m, unknown material -> " + unknown?.material + ", legacy and raycast fallback " + legacy?.material + "/" + fallback?.material, ok);

  w.material = "wood";
  for (const dt of [0.001, 0.002]) {
    const p = all.find((a) => a.id === "dji-mini-3")!;
    const s = new Simulator(p, { dt, world: ad, armed: false });
    place(s, top);
    const restZ = s.body.s.p.z;
    s.body.s.p.z += 0.03; // centres of the feet start inside the solid
    s.contact.reset();
    s.step(zero);
    const after1 = s.body.s.p.z - restZ;
    for (let i = 0; i < Math.round(1 / dt); i++) s.step(zero);
    const end = s.body.s.p.z - restZ;
    rec("P-COL-12b", "dji-mini-3 " + Math.round(1 / dt) + "Hz", "started 30 mm inside: after one step " + (after1 * 1000).toFixed(2) + " mm, after 1 s " + (end * 1000).toFixed(2) +
      " mm, material " + s.lastContact?.material, after1 <= 0.0005 && Math.abs(end) <= 0.002 && s.lastContact?.material === "wood");
  }
}

console.log("\n" + pass + "/" + (pass + fail) + " fleet contact checks passed, " + fail + " failed.");

export const contactFleetSummary = { pass, fail };
