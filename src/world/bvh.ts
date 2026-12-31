import * as THREE from "three";
import {
  acceleratedRaycast,
  computeBoundsTree,
  disposeBoundsTree,
} from "three-mesh-bvh";

let installed = false;

export function installBvh(): void {
  if (installed) return;
  THREE.BufferGeometry.prototype.computeBoundsTree = computeBoundsTree;
  THREE.BufferGeometry.prototype.disposeBoundsTree = disposeBoundsTree;
  THREE.Mesh.prototype.raycast = acceleratedRaycast;
  installed = true;
}

export function buildBvh(root: THREE.Object3D): void {
  const t0 = performance.now();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geometry = obj.geometry;
    if (!geometry.boundsTree) {
      geometry.computeBoundsTree();
    }
  });
  const marks = ((globalThis as { __aetherLoadMarks?: Record<string, number> }).__aetherLoadMarks ??= {});
  marks.bvh = (marks.bvh ?? 0) + (performance.now() - t0);
}

