import * as THREE from "three";
import type { Box3 } from "three";
import type { ExtendedTriangle, MeshBVH } from "three-mesh-bvh";
import type { SurfaceMaterial, SweepCollisionHit } from "../physics/types";
import type { Vec3 } from "../physics/types";
import { collisionMeshes, prepareCollisionRoot } from "./nedCollision";

const sweepStart = new THREE.Vector3();
const sweepEnd = new THREE.Vector3();
const sweepDelta = new THREE.Vector3();
const sweepDirection = new THREE.Vector3();
const sweepBox = new THREE.Box3();
const sweepClosest = new THREE.Vector3();
const sweepCentre = new THREE.Vector3();
const sweepBestPoint = new THREE.Vector3();
const sweepBestNormal = new THREE.Vector3();
const sweepNormal = new THREE.Vector3();

const MISS_POINT = { x: 0, y: 0, z: 0 };
const MISS_NORMAL = { x: 0, y: 0, z: -1 };

function miss(): SweepCollisionHit {
  return {
    hit: false,
    toi: 1,
    point: { ...MISS_POINT },
    normal: { ...MISS_NORMAL },
    material: "grass",
    startedInside: false,
  };
}

interface CachedTriangle {
  mesh: THREE.Mesh;
  tri: ExtendedTriangle;
  box: Box3;
}

interface CandidateCache {
  box: Box3;
  tris: CachedTriangle[];
}

const candidateScratch = new THREE.Box3();

/** Triangles whose bounds overlap the sweep box. Rebuilt only when the sweep leaves the cached box. */
function candidateTriangles(root: THREE.Object3D, sweep: Box3): CachedTriangle[] {
  const caches = (root.userData.sweepCandidates as CandidateCache[] | undefined) ?? [];
  const cached = caches.find((item) => item.box.containsBox(sweep));
  if (cached) return cached.tris.filter((item) => item.box.intersectsBox(sweep));
  const box = sweep.clone().expandByScalar(0.08);
  const tris: CachedTriangle[] = [];
  for (const mesh of collisionMeshes(root)) {
    const tree = mesh.geometry.boundsTree as MeshBVH | undefined;
    if (!tree) continue;
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    const bounds = mesh.geometry.boundingBox;
    if (bounds && !box.intersectsBox(bounds)) continue;
    tree.shapecast({
      intersectsBounds: (node: Box3) => node.intersectsBox(box),
      intersectsTriangle: (triangle: ExtendedTriangle) => {
        candidateScratch.makeEmpty();
        candidateScratch.expandByPoint(triangle.a);
        candidateScratch.expandByPoint(triangle.b);
        candidateScratch.expandByPoint(triangle.c);
        if (!candidateScratch.intersectsBox(box)) return false;
        tris.push({ mesh, tri: triangle.clone(), box: candidateScratch.clone() });
        return false;
      },
    });
  }
  caches.push({ box, tris });
  if (caches.length > 16) caches.shift();
  root.userData.sweepCandidates = caches;
  return tris.filter((item) => item.box.intersectsBox(sweep));
}

function materialOf(object: THREE.Object3D): SurfaceMaterial {
  const tagged = object.userData.material as SurfaceMaterial | undefined;
  if (tagged) return tagged;
  const surface = object.userData.surface;
  if (surface === "water") return "water";
  if (surface === "landmark" || surface === "building") return "concrete";
  return "grass";
}

function segmentDistance(
  triangle: ExtendedTriangle,
  start: THREE.Vector3,
  end: THREE.Vector3,
  closest: THREE.Vector3,
  radius: number,
): number {
  const step = Math.max(0.005, Math.min(0.05, radius || 0.05));
  const length = start.distanceTo(end);
  // A step shorter than the sample spacing only needs the two ends. Longer sweeps keep the old density.
  const samples = length < step ? 1 : Math.max(8, Math.ceil(length / step));
  let best = Infinity;
  for (let i = 0; i <= samples; i++) {
    sweepCentre.copy(start).lerp(end, i / samples);
    triangle.closestPointToPoint(sweepCentre, closest);
    best = Math.min(best, closest.distanceTo(sweepCentre));
  }
  return best;
}

/**
 * Conservative sphere sweep against NED collision meshes.
 * A contact at the end of the motion counts, and a thin triangle between samples is not skipped.
 */
export function sweepNedLocal(root: THREE.Object3D, from: Vec3, to: Vec3, radius: number): SweepCollisionHit {
  if (root.userData.collisionReady !== true) prepareCollisionRoot(root);
  const start = sweepStart.set(from.x, from.y, from.z);
  const end = sweepEnd.set(to.x, to.y, to.z);
  const delta = sweepDelta.copy(end).sub(start);
  const length = delta.length();
  const direction = sweepDirection;
  if (length > 1e-9) direction.copy(delta).multiplyScalar(1 / length);
  else direction.set(0, 0, 1);
  sweepBox.setFromPoints([start, end]).expandByScalar(Math.max(radius, 0) + 1e-4);

  let bestToi = 1;
  const bestPoint = sweepBestPoint;
  const bestNormal = sweepBestNormal.set(0, 0, -1);
  let bestMaterial: SurfaceMaterial = "grass";
  let startedInside = false;
  let hitAny = false;

  const closest = sweepClosest;
  const centre = sweepCentre;
  const candidates = candidateTriangles(root, sweepBox);

  for (const candidate of candidates) {
    const triangle = candidate.tri;
    const obj = candidate.mesh;
    {
        triangle.closestPointToPoint(start, closest);
        const startGap = closest.distanceTo(start);
        if (startGap <= radius + 1e-4) startedInside = true;
        if (segmentDistance(triangle, start, end, closest, radius) > radius + 1e-4) continue;

        let hitToi = startGap <= radius + 1e-4 ? 0 : 1;
        if (hitToi > 0) {
          let lo = 0;
          let hi = 1;
          const probes = Math.max(16, Math.ceil(length / Math.max(0.005, Math.min(0.05, radius || 0.05))));
          for (let i = 1; i <= probes; i++) {
            const toi = i / probes;
            centre.copy(start).addScaledVector(direction, length * toi);
            triangle.closestPointToPoint(centre, closest);
            if (closest.distanceTo(centre) <= radius + 1e-4) {
              hi = toi;
              break;
            }
            lo = toi;
          }
          for (let step = 0; step < 18; step++) {
            const mid = (lo + hi) / 2;
            centre.copy(start).addScaledVector(direction, length * mid);
            triangle.closestPointToPoint(centre, closest);
            if (closest.distanceTo(centre) <= radius + 1e-4) hi = mid;
            else lo = mid;
          }
          hitToi = hi;
        }
        centre.copy(start).addScaledVector(direction, length * hitToi);
        triangle.closestPointToPoint(centre, closest);
        if (closest.distanceTo(centre) <= radius + 1e-3 && hitToi <= bestToi) {
          const hi = hitToi;
          bestToi = hi;
          bestPoint.copy(closest);
          bestNormal.copy(triangle.getNormal(sweepNormal));
          if (bestNormal.dot(direction) > 0) bestNormal.negate();
          bestMaterial = materialOf(obj);
          hitAny = true;
        }
    }
  }

  if (!hitAny && !startedInside) return miss();
  if (!hitAny && startedInside) {
    return {
      hit: true,
      toi: 0,
      point: { x: from.x, y: from.y, z: from.z },
      normal: { x: 0, y: 0, z: -1 },
      material: "grass",
      startedInside: true,
    };
  }
  return {
    hit: true,
    toi: bestToi,
    point: { x: bestPoint.x, y: bestPoint.y, z: bestPoint.z },
    normal: { x: bestNormal.x, y: bestNormal.y, z: bestNormal.z },
    material: bestMaterial,
    startedInside,
  };
}
