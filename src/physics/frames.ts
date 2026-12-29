import type { Quat, Vec3 } from "./math";
import { quatNormalize } from "./math";

/**
 * Frame conversion lives at the physics/render boundary.
 * Physics: world NED, body FRD, quaternion body→world.
 * Render / glTF: +Y up, -Z forward, +X right, origin at the CG.
 *
 * three.x = east, three.y = -down, three.z = -north
 */
export function nedToRender(ned: Vec3): Vec3 {
  return { x: ned.y, y: -ned.z, z: -ned.x };
}

export function renderToNed(render: Vec3): Vec3 {
  return { x: -render.z, y: render.x, z: -render.y };
}

/** Body FRD vector to the glTF body frame: [right, up, -forward] = [y, -z, -x]. */
export function frdToRenderBody(frd: Vec3): Vec3 {
  return { x: frd.y, y: -frd.z, z: -frd.x };
}

type Mat3 = [number, number, number, number, number, number, number, number, number];

const NED_TO_RENDER: Mat3 = [0, 1, 0, 0, 0, -1, -1, 0, 0];

function quatToMat(q: Quat): Mat3 {
  const { x, y, z, w } = q;
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y - z * w),
    2 * (x * z + y * w),
    2 * (x * y + z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z - x * w),
    2 * (x * z - y * w),
    2 * (y * z + x * w),
    1 - 2 * (x * x + y * y),
  ];
}

function matMul(a: Mat3, b: Mat3): Mat3 {
  const out = [0, 0, 0, 0, 0, 0, 0, 0, 0] as unknown as Mat3;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      out[row * 3 + col] =
        a[row * 3]! * b[col]! + a[row * 3 + 1]! * b[3 + col]! + a[row * 3 + 2]! * b[6 + col]!;
    }
  }
  return out;
}

function transpose(m: Mat3): Mat3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

function matToQuat(m: Mat3): Quat {
  const trace = m[0] + m[4] + m[8];
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    return quatNormalize({ w: 0.25 * s, x: (m[7] - m[5]) / s, y: (m[2] - m[6]) / s, z: (m[3] - m[1]) / s });
  }
  if (m[0] > m[4] && m[0] > m[8]) {
    const s = Math.sqrt(1 + m[0] - m[4] - m[8]) * 2;
    return quatNormalize({ w: (m[7] - m[5]) / s, x: 0.25 * s, y: (m[1] + m[3]) / s, z: (m[2] + m[6]) / s });
  }
  if (m[4] > m[8]) {
    const s = Math.sqrt(1 + m[4] - m[0] - m[8]) * 2;
    return quatNormalize({ w: (m[2] - m[6]) / s, x: (m[1] + m[3]) / s, y: 0.25 * s, z: (m[5] + m[7]) / s });
  }
  const s = Math.sqrt(1 + m[8] - m[0] - m[4]) * 2;
  return quatNormalize({ w: (m[3] - m[1]) / s, x: (m[2] + m[6]) / s, y: (m[5] + m[7]) / s, z: 0.25 * s });
}

/** Convert a body-FRD→world-NED quaternion into a render-body→render-world quaternion. */
export function nedFrdQuatToRender(q: Quat): Quat {
  const renderFromNed = NED_TO_RENDER;
  const nedFromRender = transpose(NED_TO_RENDER);
  return matToQuat(matMul(renderFromNed, matMul(quatToMat(q), nedFromRender)));
}

export function renderQuatToNedFrd(q: Quat): Quat {
  const renderFromNed = NED_TO_RENDER;
  const nedFromRender = transpose(NED_TO_RENDER);
  return matToQuat(matMul(nedFromRender, matMul(quatToMat(q), renderFromNed)));
}
