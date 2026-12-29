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

/**
 * Sphere sweep against NED collision meshes using three-mesh-bvh shapecast.
 * Vertices are already in NED and mesh world matrices are identity.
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

  const sphereStart = new THREE.Sphere(start, radius);
  const closest = new THREE.Vector3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry.boundsTree) return;
    obj.geometry.boundsTree.shapecast({
      intersectsBounds: (box: Box3) => box.intersectsBox(sweepBox),
      intersectsTriangle: (triangle: ExtendedTriangle) => {
        triangle.closestPointToPoint(start, closest);
        if (closest.distanceTo(start) <= radius + 1e-4) startedInside = true;

        const samples = Math.max(2, Math.ceil(length / Math.max(radius * 0.5, 0.25)));
        for (let i = 0; i <= samples; i++) {
          const toi = i / samples;
          const centre = start.clone().addScaledVector(direction, length * toi);
          triangle.closestPointToPoint(centre, closest);
          const dist = closest.distanceTo(centre);
          if (dist <= radius + 1e-4) {
            if (toi < bestToi) {
              bestToi = toi;
              bestPoint.copy(closest);
              bestNormal.copy(triangle.getNormal(new THREE.Vector3()));
              if (bestNormal.dot(direction) > 0) bestNormal.negate();
              bestMaterial = materialOf(obj);
              hitAny = true;
            }
            break;
          }
        }
        return false;
      },
    });
  });

  if (!hitAny && !startedInside) {
    // startedInside can still be true with no later contact if the sphere begins overlapping.
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.geometry.boundsTree) return;
      if (obj.geometry.boundsTree.intersectsSphere(sphereStart)) startedInside = true;
    });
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
