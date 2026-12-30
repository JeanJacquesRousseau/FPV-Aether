import * as THREE from "three";
import type { Box3 } from "three";
import type { ExtendedTriangle } from "three-mesh-bvh";
import type { SurfaceMaterial, SweepCollisionHit } from "../physics/types";
import type { Vec3 } from "../physics/types";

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
  const samples = Math.max(8, Math.ceil(start.distanceTo(end) / step));
  let best = Infinity;
  const centre = new THREE.Vector3();
  for (let i = 0; i <= samples; i++) {
    centre.copy(start).lerp(end, i / samples);
    triangle.closestPointToPoint(centre, closest);
    best = Math.min(best, closest.distanceTo(centre));
  }
  return best;
}

/**
 * Conservative sphere sweep against NED collision meshes.
 * A contact at the end of the motion counts, and a thin triangle between samples is not skipped.
 */
export function sweepNedLocal(root: THREE.Object3D, from: Vec3, to: Vec3, radius: number): SweepCollisionHit {
  root.updateMatrixWorld(true);
  const start = new THREE.Vector3(from.x, from.y, from.z);
  const end = new THREE.Vector3(to.x, to.y, to.z);
  const delta = end.clone().sub(start);
  const length = delta.length();
  const direction = length > 1e-9 ? delta.clone().multiplyScalar(1 / length) : new THREE.Vector3(0, 0, 1);
  const sweepBox = new THREE.Box3().setFromPoints([start, end]).expandByScalar(Math.max(radius, 0) + 1e-4);

  let bestToi = 1;
  let bestPoint = new THREE.Vector3();
  let bestNormal = new THREE.Vector3(0, 0, -1);
  let bestMaterial: SurfaceMaterial = "grass";
  let startedInside = false;
  let hitAny = false;

  const closest = new THREE.Vector3();
  const centre = new THREE.Vector3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry.boundsTree) {
      return;
    }
    obj.geometry.boundsTree.shapecast({
      intersectsBounds: (box: Box3) => box.intersectsBox(sweepBox),
      intersectsTriangle: (triangle: ExtendedTriangle) => {
        triangle.closestPointToPoint(start, closest);
        const startGap = closest.distanceTo(start);
        if (startGap <= radius + 1e-4) startedInside = true;
        if (segmentDistance(triangle, start, end, closest, radius) > radius + 1e-4) return false;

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
          bestNormal.copy(triangle.getNormal(new THREE.Vector3()));
          if (bestNormal.dot(direction) > 0) bestNormal.negate();
          bestMaterial = materialOf(obj);
          hitAny = true;
        }
        return false;
      },
    });
  });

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
