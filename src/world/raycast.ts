import * as THREE from "three";
import type { CollisionHit, Vec3 } from "../physics/types";

const raycaster = new THREE.Raycaster();
raycaster.firstHitOnly = true;

export function raycastRoot(
  root: THREE.Object3D,
  origin: Vec3,
  direction: Vec3,
  maxDistance: number,
): CollisionHit | null {
  const dir = new THREE.Vector3(direction.x, direction.y, direction.z);
  if (dir.lengthSq() < 1e-12) return null;
  dir.normalize();
  raycaster.near = 0;
  raycaster.far = maxDistance;
  raycaster.set(new THREE.Vector3(origin.x, origin.y, origin.z), dir);
  const hits = raycaster.intersectObject(root, true);
  const hit = hits[0];
  if (!hit || !hit.face) return null;
  const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
  return {
    point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
    normal: { x: normal.x, y: normal.y, z: normal.z },
    distance: hit.distance,
  };
}

export function groundHeightFromRay(root: THREE.Object3D, x: number, z: number, startY: number, maxDrop: number): number | null {
  const hit = raycastRoot(root, { x, y: startY, z }, { x: 0, y: -1, z: 0 }, maxDrop);
  return hit ? hit.point.y : null;
}
