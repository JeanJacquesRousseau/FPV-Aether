import * as THREE from "three";
import type { MeshBVH } from "three-mesh-bvh";
import type { NativeSweepHit, SurfaceKind, Vec3 } from "../physics/types";
import { nedToRender, renderToNed } from "../coords/nedRender";
import { raycastRoot } from "./raycast";

interface CachedMesh {
  mesh: THREE.Mesh;
  box: THREE.Box3;
  surface: SurfaceKind;
}

interface MeshHit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  signed: number;
  surface: SurfaceKind;
}

const localPoint = new THREE.Vector3();
const worldPoint = new THREE.Vector3();
const hitWorld = new THREE.Vector3();
const worldNormal = new THREE.Vector3();
const closest = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
const tri = new THREE.Triangle();
const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const sphere = new THREE.Sphere();
const meshCache = new WeakMap<THREE.Object3D, { gen: number; meshes: CachedMesh[] }>();

/** Drop the cached BVH mesh list after collision geometry changes. */
export function invalidateSphereSweepCache(root: THREE.Object3D): void {
  meshCache.delete(root);
  root.userData.sweepCacheGen = (root.userData.sweepCacheGen ?? 0) + 1;
}

function surfaceOf(mesh: THREE.Mesh): SurfaceKind {
  const name = mesh.name.toLowerCase();
  if (name.includes("water")) return "water";
  if (name.includes("gate") || name.includes("tower") || name.includes("box")) return "building";
  return "terrain";
}

function meshesOf(root: THREE.Object3D): CachedMesh[] {
  const gen = root.userData.sweepCacheGen ?? 0;
  const cached = meshCache.get(root);
  if (cached && cached.gen === gen) return cached.meshes;
  root.updateMatrixWorld(true);
  const list: CachedMesh[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry.boundsTree) return;
    if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
    const box = obj.geometry.boundingBox!.clone().applyMatrix4(obj.matrixWorld);
    list.push({ mesh: obj, box, surface: surfaceOf(obj) });
  });
  meshCache.set(root, { gen, meshes: list });
  return list;
}

function faceNormal(mesh: THREE.Mesh, faceIndex: number, target: THREE.Vector3): THREE.Vector3 {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex();
  const i0 = index ? index.getX(faceIndex * 3) : faceIndex * 3;
  const i1 = index ? index.getX(faceIndex * 3 + 1) : faceIndex * 3 + 1;
  const i2 = index ? index.getX(faceIndex * 3 + 2) : faceIndex * 3 + 2;
  a.fromBufferAttribute(position, i0);
  b.fromBufferAttribute(position, i1);
  c.fromBufferAttribute(position, i2);
  tri.set(a, b, c);
  tri.getNormal(target);
  return target.transformDirection(mesh.matrixWorld).normalize();
}

function closestMeshHit(root: THREE.Object3D, point: Vec3, maxDistance: number): MeshHit | null {
  worldPoint.set(point.x, point.y, point.z);
  sphere.center.copy(worldPoint);
  sphere.radius = maxDistance;
  let best: MeshHit | null = null;
  for (const item of meshesOf(root)) {
    if (!item.box.intersectsSphere(sphere)) continue;
    localPoint.copy(worldPoint);
    item.mesh.worldToLocal(localPoint);
    const hit = (item.mesh.geometry.boundsTree as MeshBVH).closestPointToPoint(localPoint, closest, 0, maxDistance);
    if (!hit) continue;
    hitWorld.copy(hit.point);
    item.mesh.localToWorld(hitWorld);
    faceNormal(item.mesh, hit.faceIndex, worldNormal);
    const signed = (worldPoint.x - hitWorld.x) * worldNormal.x
      + (worldPoint.y - hitWorld.y) * worldNormal.y
      + (worldPoint.z - hitWorld.z) * worldNormal.z;
    if (!best || Math.abs(signed) < Math.abs(best.signed)) {
      best = {
        point: hitWorld.clone(),
        normal: worldNormal.clone(),
        signed,
        surface: item.surface,
      };
    }
  }
  return best;
}

function overlapHit(root: THREE.Object3D, point: Vec3, radius: number): NativeSweepHit | null {
  const hit = closestMeshHit(root, point, Math.max(radius + 0.05, 0.08));
  if (!hit || hit.signed >= radius) return null;
  return {
    hit: true,
    toi: 0,
    point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
    normal: { x: hit.normal.x, y: hit.normal.y, z: hit.normal.z },
    surface: hit.surface,
    startedInside: hit.signed < 0,
    depth: radius - hit.signed,
  };
}

/** Swept sphere against BVH meshes in the world's render frame. */
export function sweepSphereRoot(
  root: THREE.Object3D,
  from: Vec3,
  to: Vec3,
  radius: number,
): NativeSweepHit | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const len = Math.hypot(dx, dy, dz);

  // placeOnGround sweeps 20 km with radius 0. A centre ray finds the surface.
  if (radius <= 1e-6) {
    if (len < 1e-9) return null;
    const dir = { x: dx / len, y: dy / len, z: dz / len };
    const hit = raycastRoot(root, from, dir, len);
    if (!hit) return null;
    return {
      hit: true,
      toi: Math.max(0, Math.min(1, hit.distance / len)),
      point: hit.point,
      normal: hit.normal,
      surface: hit.surface,
      startedInside: false,
      depth: 0,
    };
  }

  const start = overlapHit(root, from, radius);
  if (start) return start;

  const steps = Math.min(64, Math.max(1, Math.ceil(len / Math.max(radius * 0.5, 0.005))));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const sample = { x: from.x + dx * t, y: from.y + dy * t, z: from.z + dz * t };
    const hit = overlapHit(root, sample, radius);
    if (hit) return { ...hit, toi: t };
  }
  return null;
}

/** Swept sphere against a Y-up render root, with NED inputs and a NED hit. */
export function sweepSphereNed(
  root: THREE.Object3D,
  from: Vec3,
  to: Vec3,
  radius: number,
): NativeSweepHit | null {
  const renderFrom = nedToRender(from);
  const renderTo = nedToRender(to);
  const hit = sweepSphereRoot(
    root,
    { x: renderFrom.x, y: renderFrom.y, z: renderFrom.z },
    { x: renderTo.x, y: renderTo.y, z: renderTo.z },
    radius,
  );
  if (!hit) return null;
  const point = renderToNed(new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z));
  const normal = renderToNed(new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z));
  return { ...hit, point, normal };
}
