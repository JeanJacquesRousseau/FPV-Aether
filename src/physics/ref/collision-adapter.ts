/**
 * Adapters (v1.3, extended v1.3.2) from raycast world interfaces to the physics CollisionQuery.
 * All coordinates are local NED, metres.
 *
 * v1.3.2: when Maps provides the native sweepCollision(from, to, radius), it is used directly, including
 * startedInside (the solver pushes the body out along the normal). Every hit's material is mapped to
 * MATERIALS. Without a native sweep, or without a usable material, the adapter falls back to raycasts and
 * to the surface-kind mapping.
 */
import { v3 } from "./math";
import type { Vec3 } from "./math";
import { MATERIALS } from "./collision";
import type { CollisionQuery, ContactSample, SweepHit, SurfaceMaterial, SurfaceKind } from "./collision";

export interface RayHit {
  point: Vec3;
  normal: Vec3;
  distance: number;
  surface?: SurfaceKind;
  material?: string | null;
  /** Optional: the ray/sphere started inside solid geometry. */
  startedInside?: boolean;
}

/** Maps v1.3.2 sphere sweep result. */
export interface NativeSweepResult {
  hit: boolean;
  /** Fraction of the motion, 0..1. */
  toi: number;
  point: Vec3;
  normal: Vec3;
  material?: string | null;
  surface?: SurfaceKind;
  startedInside?: boolean;
  /** Optional penetration depth when startedInside, m. Otherwise derived from point and normal. */
  depth?: number;
}

export interface RaycastWorld {
  queryCollision(origin: Vec3, direction: Vec3, maxDistance: number): RayHit | null;
  /** Optional Maps swept sphere. Legacy worlds return RayHit | null and are still accepted. */
  sweepCollision?(from: Vec3, to: Vec3, radius: number): NativeSweepResult | RayHit | null;
  getGroundDown?(north: number, east: number): number | null;
}

const DIRS: Vec3[] = (() => {
  const out: Vec3[] = [];
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    if (x || y || z) { const l = Math.hypot(x, y, z); out.push(v3(x / l, y / l, z / l)); }
  }
  return out;
})();

const KIND_MATERIAL: Record<string, SurfaceMaterial> = {
  terrain: "grass", building: "concrete", landmark: "concrete", water: "water", vegetation: "grass", prop: "wood",
};

const ALIASES: Record<string, SurfaceMaterial> = {
  lawn: "grass", dirt: "grass", soil: "grass", earth: "grass", meadow: "grass",
  tarmac: "asphalt", road: "asphalt", pavement: "concrete", cement: "concrete", stone: "concrete", brick: "concrete",
  timber: "wood", ice: "snow", sea: "water", lake: "water", river: "water",
};

/** Known material or alias -> MATERIALS key; otherwise null. */
export function mapMaterial(name?: string | null): SurfaceMaterial | null {
  if (typeof name !== "string") return null;
  const k = name.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(MATERIALS, k)) return k as SurfaceMaterial;
  return Object.prototype.hasOwnProperty.call(ALIASES, k) ? ALIASES[k]! : null;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

function unit(n: Vec3): Vec3 {
  const l = Math.hypot(n.x, n.y, n.z);
  return l > 1e-12 ? v3(n.x / l, n.y / l, n.z / l) : v3(0, 0, -1);
}

export class RaycastCollisionAdapter implements CollisionQuery {
  constructor(public world: RaycastWorld, public defaultMaterial: SurfaceMaterial = "grass") {}

  private material(h: { material?: string | null; surface?: SurfaceKind }): SurfaceMaterial {
    return mapMaterial(h.material) ?? (h.surface ? KIND_MATERIAL[h.surface] ?? this.defaultMaterial : this.defaultMaterial);
  }

  /** Native swept sphere, normalising both the v1.3.2 and the legacy return shapes. */
  private nativeSweep(p0: Vec3, p1: Vec3, r: number, fetched?: NativeSweepResult | RayHit | null): SweepHit | null {
    const h = fetched === undefined ? this.world.sweepCollision!(p0, p1, r) : fetched;
    if (!h) return null;
    const len = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
    let toi: number;
    let extraDepth: number | undefined;
    if ("hit" in h) {
      if (!h.hit && !h.startedInside) return null;
      toi = Number.isFinite(h.toi) ? clamp01(h.toi) : 0;
      extraDepth = h.depth;
    } else {
      toi = len > 1e-12 ? clamp01(h.distance / len) : 0;
    }
    const n = unit(h.normal);
    const out: SweepHit = { toi, normal: n, material: this.material(h), surface: h.surface };
    if (extraDepth !== undefined && Number.isFinite(extraDepth)) out.depth = Math.max(0, extraDepth);
    if (h.startedInside) {
      out.toi = 0;
      out.startedInside = true;
      let depth = out.depth ?? 0;
      if (out.depth === undefined) {
        if (h.point) depth = r - ((p0.x - h.point.x) * n.x + (p0.y - h.point.y) * n.y + (p0.z - h.point.z) * n.z);
        else depth = r;
      }
      out.depth = Math.max(0, depth);
    }
    return out;
  }

  querySphere(p: Vec3, r: number): ContactSample | null {
    if (this.world.sweepCollision) {
      // Read the raw sweep once. nativeSweep maps an unknown name to the default material,
      // which would otherwise look resolved and skip the surface raycasts.
      const raw = this.world.sweepCollision(p, p, r);
      const hit = this.nativeSweep(p, p, r, raw);
      if (!hit) return null;
      let material = hit.material;
      let surface = hit.surface;
      const rawMaterial = raw && "material" in raw ? raw.material : null;
      const rawSurface = raw?.surface;
      // Native sweeps may omit a usable material. Raycasts still carry the surface kind.
      // Once the sweep has resolved a known material, the 26 raycasts only repeat that lookup.
      if (!rawSurface && mapMaterial(rawMaterial) === null) {
        const ray = this.querySphereByRaycast(p, r);
        if (ray) {
          material = ray.material;
          surface = ray.surface;
        }
      }
      return {
        depth: hit.depth ?? r,
        normal: hit.normal,
        material,
        surface,
      };
    }
    return this.querySphereByRaycast(p, r);
  }

  private querySphereByRaycast(p: Vec3, r: number): ContactSample | null {
    let best: ContactSample | null = null;
    for (const d of DIRS) {
      // Nearby overlap uses the sphere radius. A centre already inside solid geometry
      // recasts farther so the exit face is still found.
      let h = this.world.queryCollision(p, d, r);
      if (h?.startedInside && r < 2) {
        const far = this.world.queryCollision(p, d, 2);
        if (far) h = far;
      }
      if (!h) continue;
      if (h.startedInside) {
        const n = unit(h.normal);
        const depth = h.point ? Math.max(0, r - ((p.x - h.point.x) * n.x + (p.y - h.point.y) * n.y + (p.z - h.point.z) * n.z)) : r;
        if (depth > 0 && (!best || depth > best.depth)) best = { depth, normal: n, material: this.material(h), surface: h.surface };
        continue;
      }
      if (h.distance >= r) continue;
      const depth = r - h.distance;
      if (!best || depth > best.depth) best = { depth, normal: { ...h.normal }, material: this.material(h), surface: h.surface };
    }
    return best;
  }

  sweepSphere(p0: Vec3, p1: Vec3, r: number): SweepHit | null {
    if (this.world.sweepCollision) {
      // Trust the native sweep, including startedInside and misses.
      return this.nativeSweep(p0, p1, r);
    }
    const q = this.querySphere(p0, r);
    if (q) {
      return {
        toi: 0,
        normal: q.normal,
        material: q.material,
        surface: q.surface,
        startedInside: q.depth >= 0.002,
        depth: q.depth,
      };
    }
    const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-12) return null;
    const dir = v3(dx / len, dy / len, dz / len);
    // Centre ray, extended by r: sphere touches a surface when its centre is r away along the normal.
    const h = this.world.queryCollision(p0, dir, len + r);
    if (h) {
      const c = Math.abs(dir.x * h.normal.x + dir.y * h.normal.y + dir.z * h.normal.z);
      const travel = h.distance - r / Math.max(c, 0.2);
      if (travel <= len) return { toi: Math.max(0, travel / len), normal: { ...h.normal }, material: this.material(h), surface: h.surface };
    }
    // Fallback: sample querySphere along the path (catches side contacts the centre ray misses).
    const steps = Math.max(1, Math.ceil(len / Math.max(0.5 * r, 0.005)));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const s = this.querySphere(v3(p0.x + dx * t, p0.y + dy * t, p0.z + dz * t), r);
      if (s) return { toi: t, normal: s.normal, material: s.material, surface: s.surface };
    }
    return null;
  }
}
