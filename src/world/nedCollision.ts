import * as THREE from "three";
import { nedToRender, renderToNed } from "../coords/nedRender";
import type { CollisionHit, Vec3 } from "../physics/types";

const raycaster = new THREE.Raycaster();
raycaster.firstHitOnly = true;

/** Raycast a Three.js Y-up root using NED origin/direction, returning a NED hit. */
export function raycastNed(
  root: THREE.Object3D,
  origin: Vec3,
  direction: Vec3,
  maxDistance: number,
): CollisionHit | null {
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

/** Downward ground sample in NED. Returns Down, or null if nothing is hit. */
export function groundDownFromRay(root: THREE.Object3D, north: number, east: number, startUpM: number, maxDrop: number): number | null {
  const hit = raycastNed(root, { x: north, y: east, z: -startUpM }, { x: 0, y: 0, z: 1 }, maxDrop);
  return hit ? hit.point.z : null;
}
