import * as THREE from "three";
import { nedToRender, renderToNed } from "../coords/nedRender";
import type { CollisionHit, SurfaceMaterial, Vec3 } from "../physics/types";
import { materialFromOsmTags } from "./surfaceMaterial";

const raycaster = new THREE.Raycaster();
raycaster.firstHitOnly = true;
const rayOrigin = new THREE.Vector3();
const rayDirection = new THREE.Vector3();
const hitNormal = new THREE.Vector3();

function prepareCollisionMaterials(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const material of materials) {
      material.side = THREE.DoubleSide;
    }
  });
}

/** Collision roots are static between chunk builds. Prepare matrices and materials once. */
export function prepareCollisionRoot(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  prepareCollisionMaterials(root);
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) meshes.push(obj);
  });
  root.userData.collisionMeshes = meshes;
  root.userData.collisionReady = true;
}

export function invalidateCollisionRoot(root: THREE.Object3D): void {
  root.userData.collisionReady = false;
  root.userData.collisionMeshes = undefined;
  root.userData.sweepCandidates = undefined;
}

export function collisionMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const cached = root.userData.collisionMeshes;
  if (Array.isArray(cached)) return cached as THREE.Mesh[];
  prepareCollisionRoot(root);
  return root.userData.collisionMeshes as THREE.Mesh[];
}

function ensureCollisionRoot(root: THREE.Object3D): void {
  if (root.userData.collisionReady === true) return;
  prepareCollisionRoot(root);
}

function nameHas(object: THREE.Object3D, token: string): boolean {
  if (object.name.includes(token)) return true;
  const parent = object.parent?.name;
  return parent !== undefined && parent.includes(token);
}

function surfaceOf(object: THREE.Object3D): CollisionHit["surface"] {
  const tagged = object.userData.surface;
  if (tagged === "water" || nameHas(object, "water")) return "water";
  if (tagged === "landmark" || nameHas(object, "landmark")) return "landmark";
  if (tagged === "building" || tagged === "prop" || nameHas(object, "building")) return "building";
  return "terrain";
}

/** Raycast a Three.js Y-up root using NED origin/direction, returning a NED hit. */
export function raycastNed(
  root: THREE.Object3D,
  origin: Vec3,
  direction: Vec3,
  maxDistance: number,
): CollisionHit | null {
  root.updateMatrixWorld(true);
  prepareCollisionMaterials(root);
  const renderOrigin = nedToRender(origin);
  const renderDir = nedToRender(direction);
  if (renderDir.lengthSq() < 1e-12) return null;
  renderDir.normalize();
  raycaster.near = 0;
  raycaster.far = maxDistance;
  raycaster.set(renderOrigin, renderDir);
  const hits = raycaster.intersectObject(root, true);
  const hit = hits[0];
  if (!hit || !hit.face) return null;
  const normalRender = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
  const point = renderToNed(hit.point);
  const normal = renderToNed(normalRender);
  return {
    point,
    normal,
    distance: hit.distance,
  };
}

/**
 * Raycast collision geometry whose vertices are already in NED and whose
 * world matrix is identity. Physics uses this path and does not read the render graph.
 */
export function raycastNedLocal(
  root: THREE.Object3D,
  origin: Vec3,
  direction: Vec3,
  maxDistance: number,
  options?: { skipGround?: boolean },
): CollisionHit | null {
  ensureCollisionRoot(root);
  rayDirection.set(direction.x, direction.y, direction.z);
  if (rayDirection.lengthSq() < 1e-12) return null;
  rayDirection.normalize();
  rayOrigin.set(origin.x, origin.y, origin.z);
  raycaster.near = 0;
  raycaster.far = maxDistance;
  raycaster.set(rayOrigin, rayDirection);
  const previousFirstHitOnly = raycaster.firstHitOnly;
  if (options?.skipGround) raycaster.firstHitOnly = false;
  const hits: THREE.Intersection[] = [];
  const ray = raycaster.ray;
  for (const mesh of collisionMeshes(root)) {
    if (!mesh.visible) continue;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox;
    if (bounds && !ray.intersectsBox(bounds)) continue;
    mesh.raycast(raycaster, hits);
  }
  hits.sort((a, b) => a.distance - b.distance);
  raycaster.firstHitOnly = previousFirstHitOnly;
  const hit = options?.skipGround
    ? hits.find((item) => {
        const surface = item.object.userData.surface;
        return (
          surface !== "terrain" &&
          surface !== "water" &&
          !nameHas(item.object, "collision-terrain") &&
          !nameHas(item.object, "collision-water")
        );
      })
    : hits[0];
  if (!hit || !hit.face) return null;
  hitNormal.copy(hit.face.normal).normalize();
  const surface = surfaceOf(hit.object);
  const material =
    (hit.object.userData.material as SurfaceMaterial | undefined) ??
    materialFromOsmTags(hit.object.userData.osmTags, surface);
  return {
    point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
    normal: { x: hitNormal.x, y: hitNormal.y, z: hitNormal.z },
    distance: hit.distance,
    surface,
    material,
  };
}

/** Downward ground sample in NED. Returns Down, or null if nothing is hit. */
export function groundDownFromRay(root: THREE.Object3D, north: number, east: number, startUpM: number, maxDrop: number): number | null {
  const hit = raycastNed(root, { x: north, y: east, z: -startUpM }, { x: 0, y: 0, z: 1 }, maxDrop);
  return hit ? hit.point.z : null;
}
