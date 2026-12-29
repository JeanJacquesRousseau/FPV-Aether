import { Matrix4, Object3D, Quaternion, Vector3 } from "three";
import type { Quat, Vec3 } from "../physics/math";

export type NedVec3 = Vec3;
export type FrdVec3 = Vec3;

export interface PoseNED {
  position: NedVec3;
  orientation: Quat;
}

const scratch = new Vector3();

/** Simulation NED -> Three.js Y-up. Applies to positions, directions and normals. */
export function nedToRender(v: NedVec3, target: Vector3 = new Vector3()): Vector3 {
  return target.set(v.y, -v.z, -v.x);
}

/** Three.js Y-up -> simulation NED. */
export function renderToNed(v: Vector3): NedVec3 {
  return { x: -v.z, y: v.x, z: -v.y };
}

/** Columns are the rendered images of NED north, east and down. */
export function rendererBasis(): Quaternion {
  const m = new Matrix4().makeBasis(
    new Vector3(0, 0, -1),
    new Vector3(1, 0, 0),
    new Vector3(0, -1, 0),
  );
  return new Quaternion().setFromRotationMatrix(m);
}

/**
 * Parent for objects whose transforms and geometry are stored in NED.
 * Add this parent directly to the Three.js scene.
 */
export function createNedRenderRoot(): Object3D {
  const root = new Object3D();
  root.name = "ned-render-root";
  root.quaternion.copy(rendererBasis());
  return root;
}

/**
 * Set the pose of a Three.js object added directly to the Y-up scene.
 * The model must use Three.js conventions: forward -Z, right +X, up +Y.
 */
export function applyNedPose(object: Object3D, pose: PoseNED): void {
  const basis = rendererBasis();
  const q = pose.orientation;
  object.position.copy(nedToRender(pose.position));
  object.quaternion
    .copy(basis)
    .multiply(new Quaternion(q.x, q.y, q.z, q.w))
    .multiply(basis.clone().invert());
}

export function nedDirectionToRender(v: NedVec3): Vec3 {
  const rendered = nedToRender(v, scratch);
  return { x: rendered.x, y: rendered.y, z: rendered.z };
}
