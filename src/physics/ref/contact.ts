/**
 * Ground contact and impact model (v1.3).
 *
 * Contact geometry: spheres fixed in body FRD.
 *  - 4 motor/arm-tip spheres at the motor positions, radius = motor bell radius.
 *  - 1 frame-bottom sphere on the body z axis.
 *  - optional landing-gear spheres (DJI camera drones).
 *  - 4 propeller-disc spheres at the motor positions, radius = prop radius, used only when the
 *    contact normal is more horizontal than vertical (|n_z| < 0.7): walls, trunks, posts.
 *    Prop strike damage is not modelled in v1.3.
 *
 * Solver, once per fixed step, after the free rigid-body integration:
 *  1. Continuous check: sweep each sphere from its position at the start of the step to its current
 *     position. If it touches, apply an impact impulse (restitution) and move the body back to the
 *     time of impact along the step displacement (no tunnelling).
 *  2. Resting check: query overlap at the current position. If the approach speed is above
 *     IMPACT_SPEED, apply an impact impulse; otherwise apply a penalty spring-damper normal force
 *     over this step.
 *  3. Friction: Coulomb, regularised. The tangential impulse cancels the tangential contact velocity
 *     but is limited to mu times the normal impulse of this step plus the sticking capacity carried
 *     from the previous step (mu * N_rest * dt). Static friction therefore holds on slopes.
 */
import { v3, vadd, vsub, vscale, vdot, vcross, qrotate, qrotateInv, clamp } from "./math";
import type { Vec3, Quat } from "./math";
import { RigidBody } from "./rigidbody";
import { MATERIALS } from "./collision";
import type { CollisionQuery, ContactSample, SurfaceMaterial, SweepHit } from "./collision";
import type { AircraftParams } from "./aircraft-params.schema";

export interface ContactSphere {
  name: string;
  /** Centre in body FRD, m, relative to CG. */
  c: Vec3;
  r: number;
  /** "ground": always active. "wall": active only for mostly horizontal normals. */
  kind: "ground" | "wall";
}

export interface ContactGeometryParams {
  motorBellRadiusM?: number;
  motorZM?: number;
  frameBottomZM?: number;
  frameRadiusM?: number;
  landingGear?: { x: number; y: number; z: number; radiusM?: number }[];
  feet?: { x: number; y: number; z: number; radiusM?: number }[];
}

/** Defaults are estimates derived from propDiameterM (see physics-spec.md, Ground contact). */
export function contactSpheres(p: AircraftParams): ContactSphere[] {
  const g = p.geometry;
  const cg: ContactGeometryParams = (g as { contact?: ContactGeometryParams }).contact ?? {};
  const D = g.propDiameterM;
  const L = g.wheelbaseM / (2 * Math.SQRT2);
  const bell = cg.motorBellRadiusM ?? clamp(0.11 * D, 0.004, 0.02);
  const motorZ = cg.motorZM ?? 0.1 * D;
  const frameBottom = cg.frameBottomZM ?? 0.1 * D;
  const frameR = cg.frameRadiusM ?? 0.3 * D;
  const out: ContactSphere[] = [];
  const signs: [number, number][] = [[-1, 1], [1, 1], [-1, -1], [1, -1]]; // RR, FR, RL, FL
  signs.forEach(([sx, sy], i) => out.push({ name: `motor${i + 1}`, c: v3(sx * L, sy * L, motorZ), r: bell, kind: "ground" }));
  out.push({ name: "frame", c: v3(0, 0, frameBottom - frameR), r: frameR, kind: "ground" });
  const gear = cg.landingGear ?? (p.class === "dji_camera"
    ? signs.map(([sx, sy]) => ({ x: sx * 0.6 * L, y: sy * 0.9 * L, z: 0.35 * D, radiusM: 0.05 * D }))
    : []);
  gear.forEach((q, i) => out.push({ name: `gear${i + 1}`, c: v3(q.x, q.y, q.z), r: q.radiusM ?? 0.05 * D, kind: "ground" }));
  // DJI FPV rests on two tall front legs and two short rear feet, matching its 3D model.
  // Without these, the single central frame sphere lets the aircraft rock on a slope.
  // An explicitly supplied landingGear keeps its existing meaning unless feet is also supplied.
  // Other aircraft in class dji_fpv (Avata 2, Neo) do not have these legs.
  const useDjiFeet = p.id === "dji-fpv" && cg.landingGear === undefined;
  const defaultFeet = useDjiFeet
    ? [[0.0745, -0.0925], [0.0745, 0.0925], [-0.0485, -0.0250], [-0.0485, 0.0250]]
        .map(([x, y]) => ({ x, y, z: 0.0635 - 0.005, radiusM: 0.005 }))
    : [];
  const feet = cg.feet ?? defaultFeet;
  feet.forEach((q, i) => out.push({ name: "foot" + (i + 1), c: v3(q.x, q.y, q.z), r: q.radiusM ?? 0.005, kind: "ground" }));
  signs.forEach(([sx, sy], i) => out.push({ name: `prop${i + 1}`, c: v3(sx * L, sy * L, motorZ - bell), r: D / 2, kind: "wall" }));
  return out;
}

/** Body-z of the lowest point of the ground contact spheres (for placing the aircraft on the ground). */
export function lowestGroundZ(spheres: ContactSphere[]): number {
  return Math.max(...spheres.filter((s) => s.kind === "ground").map((s) => s.c.z + s.r));
}

/** Largest distance from the body origin to any contact sphere surface (streaming/clearance radius). */
export function boundingRadius(spheres: ContactSphere[]): number {
  return Math.max(...spheres.map((s) => Math.hypot(s.c.x, s.c.y, s.c.z) + s.r));
}

export const CONTACT = {
  /** Resting contact natural frequency, rad/s. omega*dt = 0.30 at 1 kHz, 0.60 at 500 Hz. */
  omegaN: 300,
  /** Resting damping ratio. */
  zeta: 1.0,
  /** Approach speed above which a persistent overlap is treated as an impact, m/s. */
  impactSpeed: 0.3,
  /** Approach speed below which an impact is perfectly inelastic (no micro-bounce at rest), m/s. */
  restSpeed: 0.3,
  /** |n_z| below this: wall contact, propeller-disc spheres active. */
  wallNormalZ: 0.7,
  /** Speculative margin for the continuous check, m. */
  margin: 2e-4,
};

export interface ContactReport {
  touching: boolean;
  contacts: number;
  /** Largest approach speed along the contact normal at an impact this step, m/s. */
  impactNormalSpeed: number;
  /** Additional low-speed touch notification for aircraft with feet; separate from impact detection. */
  softLandingSpeed?: number;
  /** Sum of normal contact force magnitudes this step (impulse / dt), N. */
  normalForceN: number;
  material: SurfaceMaterial | null;
  maxPenetration: number;
}

interface BodyAccess { s: { p: Vec3; v: Vec3; q: Quat; w: Vec3 }; mass: number; inertia: { ixx: number; iyy: number; izz: number } }

/** Started-inside penetration at or above which the body is pushed out along the normal, m. */
const DEEP_INSIDE_M = 0.002;

/** Reuse a contact query only when the sphere pose is unchanged, so the replay stays bit-identical. */
function samePoint(a: Vec3, b: Vec3): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}

export class ContactSolver {
  spheres: ContactSphere[];
  private prev: Vec3[] = [];
  /** Aircraft with explicit supporting feet use the resting solver for slow ground contacts. */
  stableFeet = false;
  last: ContactReport = { touching: false, contacts: 0, impactNormalSpeed: 0, normalForceN: 0, material: null, maxPenetration: 0 };
  private sweepCache: Array<{ from: Vec3; to: Vec3; r: number; hit: SweepHit | null } | null> = [];
  private queryCache: Array<{ p: Vec3; r: number; hit: ContactSample | null } | null> = [];

  constructor(public body: RigidBody, spheres: ContactSphere[]) {
    this.spheres = spheres;
    this.reset();
  }

  reset(): void {
    this.prev = this.spheres.map((s) => this.worldCentre(s));
    this.sweepCache = this.spheres.map(() => null);
    this.queryCache = this.spheres.map(() => null);
    this.last = { touching: false, contacts: 0, impactNormalSpeed: 0, normalForceN: 0, material: null, maxPenetration: 0 };
  }

  worldCentre(s: ContactSphere): Vec3 {
    return vadd(this.body.s.p, qrotate(this.body.s.q, s.c));
  }

  private pointVelocity(rWorld: Vec3): Vec3 {
    const b = this.body.s;
    return vadd(b.v, qrotate(b.q, vcross(b.w, qrotateInv(b.q, rWorld))));
  }

  private applyImpulse(J: Vec3, rWorld: Vec3): void {
    const b = this.body as unknown as BodyAccess;
    b.s.v = vadd(b.s.v, vscale(J, 1 / b.mass));
    const tb = qrotateInv(b.s.q, vcross(rWorld, J));
    const I = b.inertia;
    b.s.w = vadd(b.s.w, v3(tb.x / I.ixx, tb.y / I.iyy, tb.z / I.izz));
  }

  private effMass(rWorld: Vec3, dir: Vec3): number {
    const b = this.body as unknown as BodyAccess;
    const rxn = qrotateInv(b.s.q, vcross(rWorld, dir));
    const I = b.inertia;
    return 1 / (1 / b.mass + rxn.x * rxn.x / I.ixx + rxn.y * rxn.y / I.iyy + rxn.z * rxn.z / I.izz);
  }

  /** Impact impulse with restitution e, then Coulomb friction on the tangential velocity. */
  private impact(i: number, n: Vec3, vn: number, mat: SurfaceMaterial, rep: ContactReport): void {
    const s = this.spheres[i];
    if (!s) return;
    const rW = vsub(this.worldCentre(s), this.body.s.p);
    const m = MATERIALS[mat];
    const e = -vn < CONTACT.restSpeed ? 0 : m.restitution;
    const mn = this.effMass(rW, n);
    const jn = -(1 + e) * vn * mn;
    this.applyImpulse(vscale(n, jn), rW);
    const vp = this.pointVelocity(rW);
    const vt = vsub(vp, vscale(n, vdot(vp, n)));
    const vtn = Math.hypot(vt.x, vt.y, vt.z);
    if (vtn > 1e-9) {
      const t = vscale(vt, 1 / vtn);
      const jt = Math.min(this.effMass(rW, t) * vtn, m.mu * jn);
      this.applyImpulse(vscale(t, -jt), rW);
    }
    rep.impactNormalSpeed = Math.max(rep.impactNormalSpeed, -vn);
  }

  /** Resolve contacts after the free integration of this step. pBefore: CG position at step start. */
  solve(world: CollisionQuery, dt: number, pBefore: Vec3): ContactReport {
    const rep: ContactReport = { touching: false, contacts: 0, impactNormalSpeed: 0, normalForceN: 0, material: null, maxPenetration: 0 };
    const b = this.body.s;
    const disp = vsub(b.p, pBefore);
    const m = this.body.mass;

    // 1. continuous check
    let earliest = 1;
    const hits: { i: number; n: Vec3; mat: SurfaceMaterial }[] = [];
    const handled = new Set<number>();
    // 0./1. v1.3.2: spheres that started deep inside solid geometry are pushed out along the normal.
    // Shallow started-inside contacts (normal resting compression) stay with the resting penalty solver.
    const sweeps = this.spheres.map((s, i) => {
      const prev = this.prev[i] ?? this.worldCentre(s);
      const next = this.worldCentre(s);
      const radius = s.r + CONTACT.margin;
      const cached = this.sweepCache[i];
      if (cached && cached.r === radius && samePoint(cached.from, prev) && samePoint(cached.to, next)) return cached.hit;
      const hit = world.sweepSphere(prev, next, radius);
      this.sweepCache[i] = { from: { ...prev }, to: { ...next }, r: radius, hit };
      return hit;
    });
    this.spheres.forEach((s, i) => {
      const h = sweeps[i];
      if (!h || !h.startedInside) return;
      if (s.kind === "wall" && Math.abs(h.normal.z) >= CONTACT.wallNormalZ) return;
      const depth = h.depth ?? 0;
      if (depth < DEEP_INSIDE_M) return;
      const c = this.worldCentre(s);
      const now = depth - vdot(vsub(c, this.prev[i] ?? c), h.normal);
      if (now > 0) b.p = vadd(b.p, vscale(h.normal, now - CONTACT.margin));
      const rW = vsub(this.worldCentre(s), b.p);
      const vn = vdot(this.pointVelocity(rW), h.normal);
      if (vn < 0) this.applyImpulse(vscale(h.normal, -vn * this.effMass(rW, h.normal)), rW);
      rep.touching = true; rep.contacts++; rep.material = h.material;
      rep.maxPenetration = Math.max(rep.maxPenetration, depth);
      handled.add(i);
    });
    this.spheres.forEach((s, i) => {
      const c1 = this.worldCentre(s);
      const h = sweeps[i];
      if (!h || h.toi <= 0 || handled.has(i)) return; // started in contact: resting path below
      if (s.kind === "wall" && Math.abs(h.normal.z) >= CONTACT.wallNormalZ) return;
      const v = this.pointVelocity(vsub(c1, b.p));
      if (vdot(v, h.normal) >= 0) return; // moving away
      // Repeated low-speed impacts otherwise back a footed aircraft off the surface and sustain
      // rocking on slopes. Let the resting spring absorb these contacts. Faster impacts are unchanged.
      // Tipped aircraft retain the original impact solver, including tip-over contact timing.
      if (this.stableFeet && s.kind === "ground" && -h.normal.z >= CONTACT.wallNormalZ &&
          vdot(qrotate(b.q, v3(0, 0, -1)), h.normal) > 0.5 &&
          h.material !== "water" && -vdot(v, h.normal) < CONTACT.restSpeed) {
        // Preserve the landing classification for the first touch.
        if (!this.last.touching && -vdot(v, h.normal) > 0.05)
          rep.softLandingSpeed = Math.max(rep.softLandingSpeed ?? 0, -vdot(v, h.normal));
        return;
      }
      if (h.toi < earliest - 1e-9) { earliest = h.toi; hits.length = 0; }
      if (h.toi <= earliest + 1e-9) hits.push({ i, n: h.normal, mat: h.material });
    });
    if (hits.length) {
      // Move back to the time of impact along this step's displacement, then a hair back along the
      // normal so the sphere starts the next step free and the resting spring does not double-count.
      b.p = vsub(b.p, vscale(disp, 1 - earliest));
      let nx = 0, ny = 0, nz = 0;
      for (const h of hits) { nx += h.n.x; ny += h.n.y; nz += h.n.z; }
      const nl = Math.hypot(nx, ny, nz) || 1;
      b.p = vadd(b.p, vscale(v3(nx / nl, ny / nl, nz / nl), 0.5 * CONTACT.margin));
      for (const h of hits) {
        const s = this.spheres[h.i];
        if (!s) continue;
        const rW = vsub(this.worldCentre(s), b.p);
        const vn = vdot(this.pointVelocity(rW), h.n);
        rep.touching = true; rep.contacts++; rep.material = h.mat;
        handled.add(h.i);
        if (vn < 0) {
          const mn = this.effMass(rW, h.n);
          const e = -vn < CONTACT.restSpeed ? 0 : MATERIALS[h.mat].restitution;
          this.impact(h.i, h.n, vn, h.mat, rep);
          rep.normalForceN += (1 + e) * -vn * mn / dt;
        }
      }
    }

    // 2./3. overlap at current position: impact or resting penalty, with friction.
    // Resting contacts are solved simultaneously and iterated (Gauss-Seidel on the accumulated
    // impulses) so that four symmetric feet share the load equally; a sequential single pass leaves
    // a residual torque that slowly spins and creeps the resting aircraft.
    const rest: { i: number; n: Vec3; rW: Vec3; mat: SurfaceMaterial; depth: number }[] = [];
    this.spheres.forEach((s, i) => {
      if (handled.has(i)) return;
      const c = this.worldCentre(s);
      const cached = this.queryCache[i];
      const q = cached && cached.r === s.r && samePoint(cached.p, c) ? cached.hit : world.querySphere(c, s.r);
      if (!(cached && cached.r === s.r && samePoint(cached.p, c))) this.queryCache[i] = { p: { ...c }, r: s.r, hit: q };
      if (!q || (s.kind === "wall" && Math.abs(q.normal.z) >= CONTACT.wallNormalZ)) return;
      const n = q.normal;
      const rW = vsub(c, b.p);
      const vn = vdot(this.pointVelocity(rW), n);
      rep.touching = true; rep.contacts++; rep.material = q.material;
      rep.maxPenetration = Math.max(rep.maxPenetration, q.depth);
      const mat = MATERIALS[q.material];
      if (vn < -CONTACT.impactSpeed) {
        const e = -vn < CONTACT.restSpeed ? 0 : mat.restitution;
        const normalImpulse = -(1 + e) * vn * this.effMass(rW, n);
        this.impact(i, n, vn, q.material, rep);
        rep.normalForceN += normalImpulse / dt;
      } else {
        rest.push({ i, n, rW, mat: q.material, depth: q.depth });
      }
    });
    if (rest.length) {
      const nShare = Math.max(4, rest.length);
      const k = (m * CONTACT.omegaN * CONTACT.omegaN) / nShare;
      const cD = (2 * CONTACT.zeta * m * CONTACT.omegaN) / nShare;
      const accN = rest.map(() => 0);
      const accT = rest.map(() => v3());
      const iters = 8;
      const h = dt / iters;
      for (let it = 0; it < iters; it++) {
        rest.forEach((r, k2) => {
          const vn = vdot(this.pointVelocity(r.rW), r.n);
          const f = Math.max(0, k * r.depth - cD * vn);
          let jn = f * h;
          // accumulated normal impulse cannot be negative
          const newAcc = Math.max(0, (accN[k2] ?? 0) + jn);
          jn = newAcc - (accN[k2] ?? 0);
          accN[k2] = newAcc;
          if (jn !== 0) this.applyImpulse(vscale(r.n, jn), r.rW);
        });
        rest.forEach((r, k2) => {
          const vp = this.pointVelocity(r.rW);
          const vt = vsub(vp, vscale(r.n, vdot(vp, r.n)));
          const vtn = Math.hypot(vt.x, vt.y, vt.z);
          if (vtn < 1e-12) return;
          const t = vscale(vt, 1 / vtn);
          const jt = -this.effMass(r.rW, t) * vtn;
          const prevT = accT[k2] ?? v3();
          let tx = prevT.x + t.x * jt, ty = prevT.y + t.y * jt, tz = prevT.z + t.z * jt;
          const lim = MATERIALS[r.mat].mu * (accN[k2] ?? 0);
          const tl = Math.hypot(tx, ty, tz);
          if (tl > lim && tl > 0) { tx *= lim / tl; ty *= lim / tl; tz *= lim / tl; }
          const dJ = v3(tx - prevT.x, ty - prevT.y, tz - prevT.z);
          accT[k2] = v3(tx, ty, tz);
          this.applyImpulse(dJ, r.rW);
        });
      }
      for (const a of accN) rep.normalForceN += a / dt;

      // Static-friction stick, footed aircraft only. Semi-implicit Euler advances the CG along
      // the slope before this resting solve cancels the tangential velocity, so a resting
      // aircraft otherwise drifts by about a_t*dt each step (~0.8 mm/s on a 5.1 deg slope).
      // If every resting contact is slow along the surface and the friction it needed stayed
      // inside mu*N, hold the tangential position of this step and clear the tangential velocity.
      const up = qrotate(b.q, v3(0, 0, -1));
      const upright = rest.some((r) => vdot(up, r.n) > 0.5);
      if (this.stableFeet && upright) {
        let nx = 0, ny = 0, nz = 0, nImp = 0, tImp = 0, maxVt = 0, muN = 0;
        rest.forEach((r, k2) => {
          nx += r.n.x; ny += r.n.y; nz += r.n.z;
          nImp += accN[k2] ?? 0;
          const t = accT[k2] ?? v3();
          tImp += Math.hypot(t.x, t.y, t.z);
          muN += MATERIALS[r.mat].mu * (accN[k2] ?? 0);
          const vp = this.pointVelocity(r.rW);
          const vt = vsub(vp, vscale(r.n, vdot(vp, r.n)));
          maxVt = Math.max(maxVt, Math.hypot(vt.x, vt.y, vt.z));
        });
        const nl = Math.hypot(nx, ny, nz);
        if (nl > 1e-9 && nImp > 0 && maxVt < 0.01 && tImp <= muN + 1e-12) {
          const n = v3(nx / nl, ny / nl, nz / nl);
          const disp = vsub(b.p, pBefore);
          const dn = vdot(disp, n);
          b.p = vsub(b.p, vsub(disp, vscale(n, dn)));
          const vn = vdot(b.v, n);
          b.v = vscale(n, vn);
        }
      }
    }

    this.prev = this.spheres.map((s) => this.worldCentre(s));
    this.last = rep;
    return rep;
  }
}
