import * as THREE from "three";
import { nedToRender, renderToNed } from "../coords/nedRender";
import type { CollisionHit, SurfaceMaterial, Vec3 } from "../physics/types";
import { materialFromOsmTags } from "./surfaceMaterial";

const raycaster = new THREE.Raycaster();
raycaster.firstHitOnly = true;

function prepareCollisionMaterials(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const material of materials) {
      material.side = THREE.DoubleSide;
    }
  });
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
  root.updateMatrixWorld(true);
  prepareCollisionMaterials(root);
  const dir = new THREE.Vector3(direction.x, direction.y, direction.z);
  if (dir.lengthSq() < 1e-12) return null;
  dir.normalize();
  raycaster.near = 0;
  raycaster.far = maxDistance;
  raycaster.set(new THREE.Vector3(origin.x, origin.y, origin.z), dir);
  const previousFirstHitOnly = raycaster.firstHitOnly;
  if (options?.skipGround) raycaster.firstHitOnly = false;
  const hits = raycaster.intersectObject(root, true);
  raycaster.firstHitOnly = previousFirstHitOnly;
  const hit = options?.skipGround
    ? hits.find((item) => {
        const surface = item.object.userData.surface;
        const name = `${item.object.name} ${item.object.parent?.name ?? ""}`;
        return surface !== "terrain" && surface !== "water" && !name.includes("collision-terrain") && !name.includes("collision-water");
      })
    : hits[0];
  if (!hit || !hit.face) return null;
  const normal = hit.face.normal.clone().normalize();
  const name = `${hit.object.name} ${hit.object.parent?.name ?? ""}`;
  const tagged = hit.object.userData.surface;
  const surface =
    tagged === "water" || name.includes("water")
      ? "water"
      : tagged === "landmark" || name.includes("landmark")
        ? "landmark"
        : tagged === "building" || tagged === "prop" || name.includes("building")
          ? "building"
          : "terrain";
  const material =
    (hit.object.userData.material as SurfaceMaterial | undefined) ??
    materialFromOsmTags(hit.object.userData.osmTags, surface);
  return {
    point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
    normal: { x: normal.x, y: normal.y, z: normal.z },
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
