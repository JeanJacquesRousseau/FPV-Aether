import type { Quat, Vec3 } from "./math";
import { quatNormalize } from "./math";

/**
 * Frame conversion lives at the physics/render boundary.
 * Physics: world NED, body FRD, quaternion body→world.
 * Each world declares where geographic east, up, and north sit in its render frame.
 * The canonical glTF frame is +X east, +Y up, -Z north.
 */
export interface RenderBasis {
  east: Vec3;
  up: Vec3;
  north: Vec3;
}

/** Canonical glTF / test-field frame: +X east, +Y up, -Z north. */
export const GLTF_RENDER_BASIS: RenderBasis = {
  east: { x: 1, y: 0, z: 0 },
  up: { x: 0, y: 1, z: 0 },
  north: { x: 0, y: 0, z: -1 },
};

/**
 * 3d-tiles-renderer ReorientationPlugin frame: +X west, +Y up, +Z north.
 * Declared here so every tiles world uses the same render↔ENU basis.
 */
export const TILES_RENDER_BASIS: RenderBasis = {
  east: { x: -1, y: 0, z: 0 },
  up: { x: 0, y: 1, z: 0 },
  north: { x: 0, y: 0, z: 1 },
};

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function addScaled(a: Vec3, b: Vec3, scale: number): Vec3 {
  return { x: a.x + b.x * scale, y: a.y + b.y * scale, z: a.z + b.z * scale };
}

export function nedToRender(ned: Vec3, basis: RenderBasis = GLTF_RENDER_BASIS): Vec3 {
  let render = addScaled({ x: 0, y: 0, z: 0 }, basis.north, ned.x);
  render = addScaled(render, basis.east, ned.y);
  render = addScaled(render, basis.up, -ned.z);
  return render;
}

export function renderToNed(render: Vec3, basis: RenderBasis = GLTF_RENDER_BASIS): Vec3 {
  return {
    x: dot(render, basis.north),
    y: dot(render, basis.east),
    z: -dot(render, basis.up),
  };
}

/** Body FRD vector to the glTF body frame: [right, up, -forward] = [y, -z, -x]. */
export function frdToRenderBody(frd: Vec3): Vec3 {
  return { x: frd.y, y: -frd.z, z: -frd.x };
}

type Mat3 = [number, number, number, number, number, number, number, number, number];

function nedToRenderMatrix(basis: RenderBasis): Mat3 {
  // Rows map NED (north, east, down) onto the world's render axes.
  return [
    basis.north.x,
    basis.east.x,
    -basis.up.x,
    basis.north.y,
    basis.east.y,
    -basis.up.y,
    basis.north.z,
    basis.east.z,
    -basis.up.z,
  ];
}

/** Body FRD to the glTF body frame. Independent of the world's render↔ENU basis. */
const FRD_TO_RENDER_BODY: Mat3 = [0, 1, 0, 0, 0, -1, -1, 0, 0];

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
export function nedFrdQuatToRender(q: Quat, basis: RenderBasis = GLTF_RENDER_BASIS): Quat {
  const renderFromNed = nedToRenderMatrix(basis);
  const frdFromRenderBody = transpose(FRD_TO_RENDER_BODY);
  return matToQuat(matMul(renderFromNed, matMul(quatToMat(q), frdFromRenderBody)));
}

export function renderQuatToNedFrd(q: Quat, basis: RenderBasis = GLTF_RENDER_BASIS): Quat {
  const nedFromRender = transpose(nedToRenderMatrix(basis));
  return matToQuat(matMul(nedFromRender, matMul(quatToMat(q), FRD_TO_RENDER_BODY)));
}
