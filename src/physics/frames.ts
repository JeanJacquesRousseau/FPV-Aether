/**
 * Frame conversion between the physics reference (world NED, body FRD) and the
 * app / Three.js render frame (+Y up, -Z north/forward at yaw 0, +X east/right).
 *
 *   render = [east, up, -north] = [ned.y, -ned.z, -ned.x]
 *   ned    = [-render.z, render.x, -render.y]
 *
 * The same linear map sends body FRD [forward, right, down] to render body
 * [right, up, -forward], which is the catalog asset frame.
 */
import type { Quat as RenderQuat, Vec3 as RenderVec3 } from "./math";
import { qFromEuler, qmul, qnormalize, type Quat as NedQuat, type Vec3 as NedVec3 } from "./ref/math";

/** Rotation that takes NED (or FRD) vectors into the render frame: [y, -z, -x]. */
const NED_TO_RENDER: NedQuat = matrixToQuat([
  [0, 1, 0],
  [0, 0, -1],
  [-1, 0, 0],
]);
const RENDER_TO_NED = conjugate(NED_TO_RENDER);

export function nedToRenderVec(v: NedVec3): RenderVec3 {
  return { x: v.y, y: -v.z, z: -v.x };
}

export function renderToNedVec(v: RenderVec3): NedVec3 {
  return { x: -v.z, y: v.x, z: -v.y };
}

export function nedBodyToRender(qBodyToNed: NedQuat): RenderQuat {
  const q = qmul(qmul(NED_TO_RENDER, qBodyToNed), RENDER_TO_NED);
  return { w: q.w, x: q.x, y: q.y, z: q.z };
}

export function renderBodyToNed(q: RenderQuat): NedQuat {
  return qmul(qmul(RENDER_TO_NED, { w: q.w, x: q.x, y: q.y, z: q.z }), NED_TO_RENDER);
}

/** Spawn yaw is about render +Y, 0 faces -Z (north). NED yaw 0 faces +X (north). */
export function spawnOrientationNed(yawRad: number): NedQuat {
  return qnormalize(qFromEuler(0, 0, yawRad));
}

function conjugate(q: NedQuat): NedQuat {
  return { w: q.w, x: -q.x, y: -q.y, z: -q.z };
}

function matrixToQuat(m: number[][]): NedQuat {
  const m00 = m[0]![0]!, m01 = m[0]![1]!, m02 = m[0]![2]!;
  const m10 = m[1]![0]!, m11 = m[1]![1]!, m12 = m[1]![2]!;
  const m20 = m[2]![0]!, m21 = m[2]![1]!, m22 = m[2]![2]!;
  const trace = m00 + m11 + m22;
  let w: number, x: number, y: number, z: number;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  return qnormalize({ w, x, y, z });
}
