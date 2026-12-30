/**
 * Ground / collision query interface (v1.3) and reference worlds for tests.
 *
 * All vectors are local NED (+X north, +Y east, +Z down), metres, same frame as the physics state.
 * The world owner (FPV Maps) implements CollisionQuery. Physics calls it only from inside the fixed
 * physics step, in a fixed order, so results must be deterministic and must not depend on wall-clock
 * time, render state or streaming order.
 */
import { v3 } from "./math";
import type { Vec3 } from "./math";

/** Contact materials with per-material friction and restitution (see MATERIALS). */
export type SurfaceMaterial = "grass" | "asphalt" | "concrete" | "wood" | "snow" | "water";

export type SurfaceKind = "terrain" | "building" | "landmark" | "water" | "vegetation" | "prop";

export interface ContactSample {
  /** Penetration depth of the query sphere into the solid, m. > 0 means overlap. */
  depth: number;
  /** Unit normal pointing out of the solid toward free space, NED. */
  normal: Vec3;
  material: SurfaceMaterial;
  surface?: SurfaceKind;
}

export interface SweepHit {
  /** Fraction of the motion at first touch, 0..1. */
  toi: number;
  /** Unit normal at the hit, out of the solid, NED. */
  normal: Vec3;
  material: SurfaceMaterial;
  surface?: SurfaceKind;
  /** v1.3.2: the sphere started inside solid geometry (native Maps sweep). */
  startedInside?: boolean;
  /** Penetration depth at the start of the sweep when startedInside, m. */
  depth?: number;
}

export interface CollisionQuery {
  /**
   * Deepest overlap of a sphere (centre p, radius r) with solid geometry, or null if none.
   * Must also report a sphere that is completely inside a solid (depth > r).
   */
  querySphere(p: Vec3, r: number): ContactSample | null;
  /**
   * First contact of a sphere swept from p0 to p1 (straight line). Null if the sweep never touches.
   * If the sphere already overlaps at p0, return toi = 0.
   * Required: without it a fast sphere can pass through a thin wall between two steps.
   */
  sweepSphere(p0: Vec3, p1: Vec3, r: number): SweepHit | null;
  /** Optional: false while collision data around p is not loaded. Physics then holds the last safe state. */
  isLoaded?(p: Vec3): boolean;
}

export interface MaterialProps {
  /** Coulomb friction coefficient, kinetic = static in v1.3. */
  mu: number;
  /** Coefficient of restitution for the aircraft contact (includes frame/gear compliance). */
  restitution: number;
}

/**
 * Estimates, not measurements. Restitution of a multirotor on a surface is dominated by the
 * compliance of arms, motor bells, ducts and landing gear, so values are low. Friction values are
 * typical dry sliding ranges for rubber/plastic feet on each surface.
 */
export const MATERIALS: Record<SurfaceMaterial, MaterialProps> = {
  grass: { mu: 0.6, restitution: 0.1 },
  asphalt: { mu: 0.7, restitution: 0.25 },
  concrete: { mu: 0.65, restitution: 0.3 },
  wood: { mu: 0.45, restitution: 0.3 },
  snow: { mu: 0.3, restitution: 0.05 },
  /** Water ends the flight (maps M-19): treated as a soft, low-friction surface until the app resets. */
  water: { mu: 0.1, restitution: 0.0 },
};

const sub = (a: Vec3, b: Vec3): Vec3 => v3(a.x - b.x, a.y - b.y, a.z - b.z);
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

/** Infinite plane through point `point` with outward unit normal `normal`. Solid is behind the plane. */
export class PlaneWorld implements CollisionQuery {
  readonly normal: Vec3;
  constructor(public point: Vec3, normal: Vec3, public material: SurfaceMaterial = "concrete", public surface: SurfaceKind = "terrain") {
    const n = Math.hypot(normal.x, normal.y, normal.z);
    this.normal = v3(normal.x / n, normal.y / n, normal.z / n);
  }
  /** Flat ground at NED Down = down (0 = origin level). */
  static flat(down = 0, material: SurfaceMaterial = "concrete"): PlaneWorld {
    return new PlaneWorld(v3(0, 0, down), v3(0, 0, -1), material, "terrain");
  }
  private signed(p: Vec3, r: number): number {
    return dot(sub(p, this.point), this.normal) - r; // > 0 free, < 0 overlap of the sphere
  }
  querySphere(p: Vec3, r: number): ContactSample | null {
    const s = this.signed(p, r);
    if (s >= 0) return null;
    return { depth: -s, normal: { ...this.normal }, material: this.material, surface: this.surface };
  }
  sweepSphere(p0: Vec3, p1: Vec3, r: number): SweepHit | null {
    const s0 = this.signed(p0, r), s1 = this.signed(p1, r);
    const hit = { normal: { ...this.normal }, material: this.material, surface: this.surface };
    if (s0 <= 0) return { toi: 0, ...hit };
    if (s1 > 0) return null;
    return { toi: s0 / (s0 - s1), ...hit };
  }
}

/** Union of several worlds; reports the deepest overlap and the earliest sweep hit. */
export class CompoundWorld implements CollisionQuery {
  constructor(public parts: CollisionQuery[]) {}
  querySphere(p: Vec3, r: number): ContactSample | null {
    let best: ContactSample | null = null;
    for (const w of this.parts) {
      const c = w.querySphere(p, r);
      if (c && (!best || c.depth > best.depth)) best = c;
    }
    return best;
  }
  sweepSphere(p0: Vec3, p1: Vec3, r: number): SweepHit | null {
    let best: SweepHit | null = null;
    for (const w of this.parts) {
      const h = w.sweepSphere(p0, p1, r);
      if (h && (!best || h.toi < best.toi)) best = h;
    }
    return best;
  }
}

/**
 * Adapter for a height field given as NED Down of the surface at (north, east), e.g. Maps
 * getGroundDown / sampleGround. Vertical surfaces (walls) are not represented; use it only for terrain.
 * The normal comes from central differences over h.
 */
export class HeightfieldWorld implements CollisionQuery {
  constructor(public down: (north: number, east: number) => number, public material: SurfaceMaterial = "grass", private h = 0.05) {}
  private normalAt(n: number, e: number): Vec3 {
    const h = this.h;
    const dn = (this.down(n + h, e) - this.down(n - h, e)) / (2 * h);
    const de = (this.down(n, e + h) - this.down(n, e - h)) / (2 * h);
    // surface z = f(n, e): tangent (1,0,dn), (0,1,de); normal with upward (-z) component
    const nx = -dn, ny = -de, nz = -1;
    const l = Math.hypot(nx, ny, nz);
    return v3(nx / l, ny / l, nz / l);
  }
  querySphere(p: Vec3, r: number): ContactSample | null {
    const n = this.normalAt(p.x, p.y);
    // vertical gap from sphere centre to surface, converted to distance along the normal
    const gap = (this.down(p.x, p.y) - p.z) * -n.z;
    const depth = r - gap;
    if (depth <= 0) return null;
    return { depth, normal: n, material: this.material, surface: "terrain" };
  }
  sweepSphere(p0: Vec3, p1: Vec3, r: number): SweepHit | null {
    if (this.querySphere(p0, r)) return { toi: 0, normal: this.normalAt(p0.x, p0.y), material: this.material, surface: "terrain" };
    const len = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
    const steps = Math.max(1, Math.ceil(len / Math.max(0.25 * r, 0.005)));
    let prev = 0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const p = v3(p0.x + (p1.x - p0.x) * t, p0.y + (p1.y - p0.y) * t, p0.z + (p1.z - p0.z) * t);
      if (this.querySphere(p, r)) {
        let lo = prev, hi = t;
        for (let k = 0; k < 20; k++) {
          const m = 0.5 * (lo + hi);
          const q = v3(p0.x + (p1.x - p0.x) * m, p0.y + (p1.y - p0.y) * m, p0.z + (p1.z - p0.z) * m);
          if (this.querySphere(q, r)) hi = m; else lo = m;
        }
        const q = v3(p0.x + (p1.x - p0.x) * hi, p0.y + (p1.y - p0.y) * hi, p0.z + (p1.z - p0.z) * hi);
        return { toi: hi, normal: this.normalAt(q.x, q.y), material: this.material, surface: "terrain" };
      }
      prev = t;
    }
    return null;
  }
}
