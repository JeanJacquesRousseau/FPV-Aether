import * as THREE from "three";

/**
 * Procedural, license-clean Three.js model of the DJI FPV (2021) for Aether FPV.
 *
 * Coordinate convention (Aether FPV visual contract):
 *   - Units: meters
 *   - Axes: +Y up, -Z forward (nose), +X right
 *   - Origin: approximate center of mass (CoM), motor/propeller pivots in Y = 0 plane
 *   - Root scale: [1, 1, 1], identity rotation
 *
 * Official DJI FPV (2021) reference dimensions:
 *   - With propellers:    255 mm (L) x 312 mm (W) x 127 mm (H)
 *   - Without propellers: 178 mm (L) x 232 mm (W) x 127 mm (H)
 *   - Diagonal wheelbase: 245 mm
 *   - Propellers:         5328S 3-blade, 134.6 mm diameter (5.3 in)
 *   - Camera gimbal:      1-axis tilt (-50° to +58° controllable, -65° to +70° mechanical)
 *
 * Design is inspired by the real aircraft's silhouette and proportions without
 * copying any DJI meshes, logos, wordmarks, or trademarked trade dress.
 */

export type Vec3Tuple = [number, number, number];

export interface DjiFpvMotorSpec {
  motorIndex: 0 | 1 | 2 | 3;
  node: string;
  label: "RR" | "FR" | "RL" | "FL";
  positionM: Vec3Tuple;
  direction: "clockwise" | "counterclockwise";
  rotationSign: -1 | 1;
  /** Symmetric rest angle (radians) so static 3-blade tips match the 255x312 mm envelope. */
  restAngleRad: number;
  /** Marked quick-release hub indicator (CW vs CCW). */
  markedHub: boolean;
}

export interface DjiFpvLedSpec {
  name: string;
  node: string;
  positionM: Vec3Tuple;
  color: string;
  role: "orientation" | "status";
}

export const DJI_FPV_SPECS = {
  id: "dji-fpv",
  displayName: "DJI FPV (2021)",
  envelopeWithPropsM: { length: 0.255, width: 0.312, height: 0.127 },
  envelopeWithoutPropsM: { length: 0.178, width: 0.232, height: 0.127 },
  diagonalWheelbaseM: 0.245,
  propDiameterM: 0.1346,
  propBlades: 3,
  propHubRatio: 0.12,
  groundOffsetM: 0.0635,
  maxOmegaRadS: 1931.6,
  camera: {
    node: "camera_mount",
    positionM: [0, 0.008, -0.089] as Vec3Tuple,
    defaultUpTiltDeg: 0,
    minTiltDeg: -50,
    maxTiltDeg: 58,
    mechanicalMinTiltDeg: -65,
    mechanicalMaxTiltDeg: 70,
    publishedFovDeg: 150,
    publishedFov60FpsDeg: 142,
    renderFovHorizontalDeg: 130.7,
    aspectRatio: 16 / 9,
  },
  lods: [
    { level: 0 as const, distanceM: 0, maxTriangles: 12000, castShadow: true },
    { level: 1 as const, distanceM: 4.9, maxTriangles: 4000, castShadow: true },
    { level: 2 as const, distanceM: 14.7, maxTriangles: 1200, castShadow: false },
  ],
  /**
   * Wide-X motor coordinates:
   *   x = ±0.09156 m, z = ±0.08139 m => diagonal = 2 * hypot(0.09156, 0.08139) = 0.24501 m (245.0 mm).
   *   Motor indexing and spinDir [-1, +1, +1, -1] follow Betaflight / catalog props-in convention.
   */
  motors: [
    {
      motorIndex: 0,
      node: "prop_0",
      label: "RR",
      positionM: [0.09157, 0, 0.08141],
      direction: "clockwise",
      rotationSign: -1,
      restAngleRad: (100.40 * Math.PI) / 180,
      markedHub: true,
    },
    {
      motorIndex: 1,
      node: "prop_1",
      label: "FR",
      positionM: [0.09157, 0, -0.08141],
      direction: "counterclockwise",
      rotationSign: 1,
      restAngleRad: (-100.40 * Math.PI) / 180,
      markedHub: false,
    },
    {
      motorIndex: 2,
      node: "prop_2",
      label: "RL",
      positionM: [-0.09157, 0, 0.08141],
      direction: "counterclockwise",
      rotationSign: 1,
      restAngleRad: (-280.40 * Math.PI) / 180,
      markedHub: false,
    },
    {
      motorIndex: 3,
      node: "prop_3",
      label: "FL",
      positionM: [-0.09157, 0, -0.08141],
      direction: "clockwise",
      rotationSign: -1,
      restAngleRad: (-79.60 * Math.PI) / 180,
      markedHub: true,
    },
  ] as DjiFpvMotorSpec[],
  leds: [
    {
      name: "front_left",
      node: "led_front_left",
      positionM: [-0.09156, -0.011, -0.094],
      color: "#2299ff",
      role: "orientation",
    },
    {
      name: "front_right",
      node: "led_front_right",
      positionM: [0.09156, -0.011, -0.094],
      color: "#2299ff",
      role: "orientation",
    },
    {
      name: "arm_front_left",
      node: "led_arm_front_left",
      positionM: [-0.061, -0.010, -0.064],
      color: "#2299ff",
      role: "orientation",
    },
    {
      name: "arm_front_right",
      node: "led_arm_front_right",
      positionM: [0.061, -0.010, -0.064],
      color: "#2299ff",
      role: "orientation",
    },
    {
      name: "rear_left",
      node: "led_rear_left",
      positionM: [-0.072, -0.007, 0.067],
      color: "#35ff70",
      role: "status",
    },
    {
      name: "rear_right",
      node: "led_rear_right",
      positionM: [0.072, -0.007, 0.067],
      color: "#35ff70",
      role: "status",
    },
    {
      name: "bottom_aux",
      node: "led_bottom_aux",
      positionM: [0, -0.0365, 0.008],
      color: "#eef6ff",
      role: "status",
    },
  ] as DjiFpvLedSpec[],
} as const;

export interface DjiFpvBuildOptions {
  /** Add subtle PointLights to front/rear/aux LEDs (off by default for batch performance). */
  includePointLights?: boolean;
  /** Initial gimbal pitch angle in degrees, clamped to [-50, 58]. Default 0. */
  initialCameraTiltDeg?: number;
  /** Start with orientation & status LEDs lit. Default true. */
  initialLedEnabled?: boolean;
  /** Start with bottom auxiliary light lit. Default false. */
  initialAuxLightEnabled?: boolean;
  /** Customize front orientation & arm LED hex color (default DJI solid blue #2299ff). */
  frontLedColor?: string | number;
}

export interface DjiFpvBounds {
  lengthM: number;
  widthM: number;
  heightM: number;
  min: Vec3Tuple;
  max: Vec3Tuple;
}

export interface DjiFpvModelHandle {
  root: THREE.Group;
  lod: THREE.LOD;
  lodGroups: [THREE.Group, THREE.Group, THREE.Group];
  /** All prop pivot Object3Ds across LODs (each named prop_0..prop_3). */
  propPivots: THREE.Object3D[];
  /** Canonical FPV camera mount node on root, oriented along -Z forward, +Y up. */
  cameraMount: THREE.Object3D;
  /** Advance all 4 propellers uniformly by normalized RPM fraction (0..1) and dt (seconds). */
  setPropRpm(rpmFraction: number, dt: number): void;
  /** Advance each motor independently from physical angular velocity (rad/s). */
  updateMotors(omegaRadS: readonly [number, number, number, number], dt: number): void;
  /** Reset propellers to their exact symmetric static rest angles. */
  resetPropAngles(): void;
  /** Toggle front/arm/rear orientation & status LEDs. */
  setLedsEnabled(enabled: boolean): void;
  /** Toggle the downward auxiliary white LED. */
  setAuxLightEnabled(enabled: boolean): void;
  /** Change the customizable front orientation & arm LED color. */
  setFrontLedColor(color: string | number): void;
  /** Set gimbal pitch angle in degrees (positive = uptilt, clamped to [-50, 58]). */
  setCameraTilt(deg: number): void;
  /** Force a single LOD level (0, 1, or 2) for preview/inspection, or null for automatic distance LOD. */
  setForcedLod(level: 0 | 1 | 2 | null): void;
  /** Count triangles in each LOD group (excluding invisible blur discs when countAll=false). */
  getTriangleCounts(): { lod0: number; lod1: number; lod2: number };
  /** Measure axis-aligned bounding box of a given LOD (with or without propellers). */
  measureBounds(options?: { includeProps?: boolean; lodLevel?: 0 | 1 | 2 }): DjiFpvBounds;
  /** Dispose all geometries, materials, and procedural textures owned by this instance. */
  dispose(): void;
}

// ============================================================================
// Procedural Canvas Textures (zero external assets; safe in headless/Node too)
// ============================================================================

function createCanvas2D(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  return { canvas, ctx };
}

function createCarbonWeaveTexture(): THREE.CanvasTexture | null {
  const res = createCanvas2D(128);
  if (!res) return null;
  const { canvas, ctx } = res;
  ctx.fillStyle = "#181b1f";
  ctx.fillRect(0, 0, 128, 128);

  const cell = 8;
  for (let y = 0; y < 128; y += cell) {
    for (let x = 0; x < 128; x += cell) {
      const phase = ((x / cell) + (y / cell)) % 4;
      const bright = phase < 2;
      const grad = ctx.createLinearGradient(x, y, x + cell, y + cell);
      if (bright) {
        grad.addColorStop(0, "#292e36");
        grad.addColorStop(0.5, "#1f2329");
        grad.addColorStop(1, "#15181c");
      } else {
        grad.addColorStop(0, "#14171b");
        grad.addColorStop(0.5, "#1c2026");
        grad.addColorStop(1, "#252a31");
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, cell - 0.5, cell - 0.5);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createPolymerRoughnessTexture(): THREE.CanvasTexture | null {
  const res = createCanvas2D(128);
  if (!res) return null;
  const { canvas, ctx } = res;
  const img = ctx.createImageData(128, 128);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    // Subtle micro-grain around mid-low roughness (~0.32..0.40)
    const v = Math.floor(82 + rand() * 20);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.needsUpdate = true;
  return tex;
}

function createPropBlurTexture(): THREE.CanvasTexture | null {
  const size = 256;
  const res = createCanvas2D(size);
  if (!res) return null;
  const { canvas, ctx } = res;
  const cx = size / 2;
  const cy = size / 2;
  const outer = size * 0.49;
  const inner = outer * (DJI_FPV_SPECS.propHubRatio * 2); // hub ratio relative to radius = 0.24

  ctx.clearRect(0, 0, size, size);

  // Soft annular gradient
  const rad = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
  rad.addColorStop(0.0, "rgba(38, 42, 48, 0.0)");
  rad.addColorStop(0.08, "rgba(42, 46, 52, 0.32)");
  rad.addColorStop(0.55, "rgba(56, 62, 70, 0.24)");
  rad.addColorStop(0.88, "rgba(180, 190, 204, 0.34)");
  rad.addColorStop(0.96, "rgba(215, 224, 236, 0.18)");
  rad.addColorStop(1.0, "rgba(215, 224, 236, 0.0)");
  ctx.fillStyle = rad;
  ctx.beginPath();
  ctx.arc(cx, cy, outer, 0, Math.PI * 2);
  ctx.arc(cx, cy, inner, 0, Math.PI * 2, true);
  ctx.fill();

  // Faint 3-lobe angular motion streaks
  for (let lobe = 0; lobe < 3; lobe++) {
    const baseAngle = (lobe * Math.PI * 2) / 3;
    for (let s = 0; s < 14; s++) {
      const a0 = baseAngle + s * 0.055;
      const a1 = a0 + 0.04;
      const alpha = 0.16 * (1 - s / 14);
      ctx.strokeStyle = `rgba(25, 28, 34, ${alpha.toFixed(3)})`;
      ctx.lineWidth = (outer - inner) * 0.82;
      ctx.beginPath();
      ctx.arc(cx, cy, (inner + outer) * 0.52, a0, a1);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// Geometry Builders
// ============================================================================

/**
 * Loft a closed smooth mesh through a series of 3D cross-section rings.
 * Each ring must have the same number of points, ordered CCW when viewed from -Z to +Z.
 */
function createLoftedGeometry(rings: THREE.Vector3[][], capEnds = true): THREE.BufferGeometry {
  const numRings = rings.length;
  const ringLen = rings[0].length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < numRings; r++) {
    const v = numRings > 1 ? r / (numRings - 1) : 0;
    for (let i = 0; i < ringLen; i++) {
      const p = rings[r][i];
      positions.push(p.x, p.y, p.z);
      uvs.push(i / ringLen, v);
    }
  }

  for (let r = 0; r < numRings - 1; r++) {
    const rowA = r * ringLen;
    const rowB = (r + 1) * ringLen;
    for (let i = 0; i < ringLen; i++) {
      const iNext = (i + 1) % ringLen;
      const a = rowA + i;
      const b = rowA + iNext;
      const c = rowB + iNext;
      const d = rowB + i;
      indices.push(a, b, d, b, c, d);
    }
  }

  if (capEnds) {
    if (ringLen === 4) {
      // Direct quad caps keep all vertices strictly on the ring radii (required by AC-PROP-01)
      indices.push(0, 2, 1, 0, 3, 2);
      const lo = (numRings - 1) * ringLen;
      indices.push(lo, lo + 1, lo + 2, lo, lo + 2, lo + 3);
    } else {
      // Front cap (ring 0)
      const frontCenterIdx = positions.length / 3;
      const fc = new THREE.Vector3();
      for (const p of rings[0]) fc.add(p);
      fc.divideScalar(ringLen);
      positions.push(fc.x, fc.y, fc.z);
      uvs.push(0.5, 0);
      for (let i = 0; i < ringLen; i++) {
        const iNext = (i + 1) % ringLen;
        indices.push(frontCenterIdx, iNext, i);
      }

      // Rear cap (last ring)
      const backCenterIdx = positions.length / 3;
      const lastOffset = (numRings - 1) * ringLen;
      const bc = new THREE.Vector3();
      for (const p of rings[numRings - 1]) bc.add(p);
      bc.divideScalar(ringLen);
      positions.push(bc.x, bc.y, bc.z);
      uvs.push(0.5, 1);
      for (let i = 0; i < ringLen; i++) {
        const iNext = (i + 1) % ringLen;
        indices.push(backCenterIdx, lastOffset + i, lastOffset + iNext);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Superellipse cross-section ring in the XY plane at given Z.
 * Supports asymmetric top/bottom heights and vertical center offset.
 */
function superellipseRing(
  z: number,
  halfWidth: number,
  topHeight: number,
  bottomHeight: number,
  centerY: number,
  segments: number,
  topExp = 2.1,
  botExp = 2.6,
  topPinch = 1.0,
): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const ca = Math.cos(theta);
    const sa = Math.sin(theta);
    const isTop = sa >= 0;
    const exp = isTop ? topExp : botExp;
    const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 2 / exp);
    const sy = Math.sign(sa) * Math.pow(Math.abs(sa), 2 / exp);
    const widthScale = isTop ? 1 - (1 - topPinch) * Math.max(0, sy) : 1;
    const x = sx * halfWidth * widthScale;
    const y = centerY + sy * (isTop ? topHeight : bottomHeight);
    pts.push(new THREE.Vector3(x, y, z));
  }
  return pts;
}

/**
 * Build the sculpted glossy aerodynamic upper canopy shell of the DJI FPV.
 * Spans z in [-0.084, +0.048], peaking smoothly at y = +0.0635 m (exact 127 mm H with feet at -0.0635 m).
 */
function createCanopyGeometry(lodLevel: 0 | 1 | 2): THREE.BufferGeometry {
  const segs = lodLevel === 0 ? 20 : lodLevel === 1 ? 12 : 8;
  // Stations from front nose brow (-Z) to rear canopy arch (+Z)
  const stations: Array<[number, number, number, number, number, number, number, number]> = [
    // [z, halfW, topH, botH, centerY, topExp, botExp, topPinch]
    [-0.085, 0.022, 0.010, 0.006, 0.021, 3.2, 2.6, 0.84],
    [-0.072, 0.034, 0.022, 0.018, 0.018, 3.2, 2.8, 0.78],
    [-0.048, 0.043, 0.038, 0.026, 0.014, 3.4, 3.0, 0.72],
    [-0.018, 0.046, 0.0495, 0.029, 0.014, 3.6, 3.0, 0.68], // sleek flat-crowned peak at 0.014 + 0.0495 = 0.0635 m
    [0.010, 0.044, 0.0465, 0.027, 0.013, 3.4, 3.0, 0.70],
    [0.032, 0.039, 0.034, 0.022, 0.011, 3.2, 3.0, 0.76],
    [0.052, 0.034, 0.022, 0.016, 0.010, 3.0, 3.0, 0.84],
  ];
  const usedStations = lodLevel === 2
    ? [stations[0], stations[2], stations[3], stations[5], stations[6]]
    : stations;

  const rings = usedStations.map(([z, hw, th, bh, cy, te, be, tp]) =>
    superellipseRing(z, hw, th, bh, cy, segs, te, be, tp),
  );
  return createLoftedGeometry(rings, true);
}

/**
 * Build the lower matte carbon-look fuselage chassis.
 * Houses the forward gimbal bay cheeks, downward vision/IR sensors, and arm roots.
 */
function createLowerChassisGeometry(lodLevel: 0 | 1 | 2): THREE.BufferGeometry {
  const segs = lodLevel === 0 ? 16 : lodLevel === 1 ? 10 : 6;
  const stations: Array<[number, number, number, number, number]> = [
    // [z, halfW, topH, botH, centerY]
    [-0.072, 0.025, 0.010, 0.012, -0.015],
    [-0.052, 0.038, 0.016, 0.018, -0.016],
    [-0.018, 0.044, 0.019, 0.020, -0.016], // belly bottom at -0.036 m
    [0.022, 0.042, 0.018, 0.020, -0.016],
    [0.058, 0.035, 0.015, 0.016, -0.014],
    [0.078, 0.027, 0.012, 0.011, -0.011],
  ];
  const usedStations = lodLevel === 2
    ? [stations[0], stations[2], stations[4], stations[5]]
    : stations;

  const rings = usedStations.map(([z, hw, th, bh, cy]) =>
    superellipseRing(z, hw, th, bh, cy, segs, 2.6, 3.0, 0.92),
  );
  return createLoftedGeometry(rings, true);
}

/**
 * Build the rear top-mounted 6S 2000 mAh Intelligent Flight Battery pack.
 * Terminates cleanly at z = +0.0890 m (matching the 178 mm no-prop length with nose at -0.0890 m).
 */
function createBatteryGeometry(lodLevel: 0 | 1 | 2): THREE.BufferGeometry {
  const segs = lodLevel === 0 ? 16 : lodLevel === 1 ? 10 : 6;
  const stations: Array<[number, number, number, number, number]> = [
    [0.020, 0.033, 0.022, 0.018, 0.015],
    [0.048, 0.032, 0.021, 0.018, 0.013],
    [0.074, 0.029, 0.018, 0.016, 0.010],
    [0.086, 0.024, 0.013, 0.012, 0.008],
    [0.089, 0.018, 0.009, 0.008, 0.007],
  ];
  const used = lodLevel === 2 ? [stations[0], stations[2], stations[4]] : stations;
  const rings = used.map(([z, hw, th, bh, cy]) =>
    superellipseRing(z, hw, th, bh, cy, segs, 2.8, 3.0, 0.9),
  );
  return createLoftedGeometry(rings, true);
}

/**
 * Build a tapered, sculpted aerodynamic arm from root to motor pod.
 */
function createArmGeometry(
  rootPos: THREE.Vector3,
  tipPos: THREE.Vector3,
  lodLevel: 0 | 1 | 2,
): THREE.BufferGeometry {
  const segs = lodLevel === 0 ? 12 : lodLevel === 1 ? 8 : 6;
  const dir = new THREE.Vector3().subVectors(tipPos, rootPos);
  const len = dir.length();
  const fwd = dir.clone().normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
  const orthoUp = new THREE.Vector3().crossVectors(right, fwd).normalize();

  const stations = lodLevel === 2
    ? [
        { t: 0.0, w: 0.012, h: 0.0085 },
        { t: 1.0, w: 0.0085, h: 0.0065 },
      ]
    : [
        { t: 0.0, w: 0.0135, h: 0.0095 },
        { t: 0.35, w: 0.011, h: 0.0082 },
        { t: 0.78, w: 0.009, h: 0.0068 },
        { t: 1.0, w: 0.0085, h: 0.0062 },
      ];

  const rings: THREE.Vector3[][] = [];
  for (const st of stations) {
    const center = rootPos.clone().addScaledVector(fwd, st.t * len);
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 0.78) * st.w;
      const sy = Math.sign(sa) * Math.pow(Math.abs(sa), 0.78) * st.h;
      const p = center.clone().addScaledVector(right, sx).addScaledVector(orthoUp, sy);
      ring.push(p);
    }
    rings.push(ring);
  }
  return createLoftedGeometry(rings, true);
}

/**
 * Build a swept aerodynamic front landing gear leg (with integrated antenna blade profile)
 * descending from under the front motor pod down to y = -0.0635 m.
 */
function createLandingGearLegGeometry(sideSign: -1 | 1, lodLevel: 0 | 1 | 2): THREE.BufferGeometry {
  const segs = lodLevel === 0 ? 10 : lodLevel === 1 ? 8 : 6;
  const xBase = sideSign * 0.09157;
  const zBase = -0.08141;
  const pts: Array<{ p: THREE.Vector3; rx: number; rz: number }> = [
    { p: new THREE.Vector3(xBase, -0.015, zBase), rx: 0.007, rz: 0.0085 },
    { p: new THREE.Vector3(xBase - sideSign * 0.003, -0.032, zBase + 0.004), rx: 0.0048, rz: 0.008 },
    { p: new THREE.Vector3(xBase - sideSign * 0.007, -0.052, zBase + 0.007), rx: 0.0042, rz: 0.0075 },
    { p: new THREE.Vector3(xBase - sideSign * 0.009, -0.061, zBase + 0.008), rx: 0.0048, rz: 0.0085 },
    { p: new THREE.Vector3(xBase - sideSign * 0.009, -0.0635, zBase + 0.008), rx: 0.0044, rz: 0.0075 },
  ];
  const used = lodLevel === 2 ? [pts[0], pts[2], pts[4]] : pts;
  const rings: THREE.Vector3[][] = used.map(({ p, rx, rz }) => {
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      ring.push(new THREE.Vector3(p.x + Math.cos(a) * rx, p.y, p.z + Math.sin(a) * rz));
    }
    return ring;
  });
  return createLoftedGeometry(rings, true);
}

/**
 * AC-PROP-01 compliant single radial propeller blade geometry:
 *   - Extends strictly from hub radius h = 0.12 * D to tip radius D/2 (never crosses hub).
 *   - Chord tapers smoothly: c(u) = D * (0.12 - 0.07 * u)  [0.12*D -> 0.05*D].
 *   - Thickness tapers smoothly: t(u) = D * (0.015 - 0.010 * u) [0.015*D -> 0.005*D].
 *   - Pitch twist decreases monotonically: beta(u) = 30° - 20° * u, leading edge UP (+Y).
 *   - Root and tip stations follow constant-radius arcs so no vertex exits [h, D/2].
 */
function createPropBladeGeometry(
  diameterM: number,
  angleRad: number,
  direction: "clockwise" | "counterclockwise",
  radialSegments: number,
): THREE.BufferGeometry {
  const hubR = diameterM * DJI_FPV_SPECS.propHubRatio;
  const tipR = diameterM * 0.5;
  // In +Y up right-handed coords:
  //   rotationSign = +1 (CCW from above) rotates +X toward -Z (decreasing angle atan2(z, x)).
  //   rotationSign = -1 (CW  from above) rotates +X toward +Z (increasing angle atan2(z, x)).
  // Therefore, the LEADING edge is at angleRad + leadDir * halfAngle, where:
  //   CCW -> leadDir = -1,  CW -> leadDir = +1.
  const leadDir = direction === "clockwise" ? 1 : -1;

  // Build 4-point beveled airfoil cross-section at each radial station (LE-top, TE-top, TE-bot, LE-bot)
  const rings: THREE.Vector3[][] = [];
  for (let s = 0; s <= radialSegments; s++) {
    const u = s / radialSegments;
    const r = hubR + (tipR - hubR) * u;
    const chord = diameterM * (0.12 - 0.07 * u);
    const thick = diameterM * (0.015 - 0.01 * u);
    const pitch = ((30 - 20 * u) * Math.PI) / 180;

    // Horizontal half-arc on constant radius r so vertices stay strictly on radius r in [hubR, tipR]
    const halfChordHoriz = (chord * 0.5) * Math.cos(pitch);
    const halfArc = halfChordHoriz / r;
    const dyPitch = (chord * 0.5) * Math.sin(pitch);
    const dyThick = thick * 0.5;

    // Leading edge (+dyPitch = UP) and trailing edge (-dyPitch = DOWN)
    const aLead = angleRad + leadDir * halfArc;
    const aTrail = angleRad - leadDir * halfArc;

    const pLeadTop = new THREE.Vector3(Math.cos(aLead) * r, dyPitch + dyThick * 0.85, Math.sin(aLead) * r);
    const pLeadBot = new THREE.Vector3(Math.cos(aLead) * r, dyPitch - dyThick * 0.55, Math.sin(aLead) * r);
    const pTrailTop = new THREE.Vector3(Math.cos(aTrail) * r, -dyPitch + dyThick * 0.55, Math.sin(aTrail) * r);
    const pTrailBot = new THREE.Vector3(Math.cos(aTrail) * r, -dyPitch - dyThick * 0.85, Math.sin(aTrail) * r);

    // Order consistently for outward normals
    if (leadDir > 0) {
      rings.push([pLeadTop, pTrailTop, pTrailBot, pLeadBot]);
    } else {
      rings.push([pTrailTop, pLeadTop, pLeadBot, pTrailBot]);
    }
  }

  return createLoftedGeometry(rings, true);
}


// ============================================================================
// Fidelity pass (v2): faceted, chamfered hard-surface geometry
// ============================================================================

type ProfilePt = [number, number];

function signedArea2(pts: ProfilePt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

/**
 * Loft a closed solid through cross-section rings (same vertex count, consistent
 * order). Flat shaded so chamfers and panel creases read as crisp facets.
 * Winding is corrected from the signed volume so normals point outward.
 */
function loftProfiles(rings: THREE.Vector3[][], flat = true, capEnds = true): THREE.BufferGeometry {
  const n = rings.length;
  const m = rings[0].length;
  const pos: number[] = [];
  const idx: number[] = [];
  for (const ring of rings) for (const p of ring) pos.push(p.x, p.y, p.z);
  for (let r = 0; r < n - 1; r++) {
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      const a = r * m + i, b = r * m + j, c = (r + 1) * m + j, d = (r + 1) * m + i;
      idx.push(a, b, d, b, c, d);
    }
  }
  if (capEnds) {
    const cap = (ringOffset: number, ring: THREE.Vector3[], flip: boolean) => {
      // Project onto the plane the ring actually spans (side-profile extrusions are constant in X).
      const span = (f: (p: THREE.Vector3) => number) => Math.max(...ring.map(f)) - Math.min(...ring.map(f));
      const sxr = span((p) => p.x), syr = span((p) => p.y);
      const contour = sxr < 1e-9
        ? ring.map((p) => new THREE.Vector2(p.z, p.y))
        : syr < 1e-9
          ? ring.map((p) => new THREE.Vector2(p.x, p.z))
          : ring.map((p) => new THREE.Vector2(p.x, p.y));
      const tris = THREE.ShapeUtils.triangulateShape(contour, []);
      for (const t of tris) {
        if (flip) idx.push(ringOffset + t[0], ringOffset + t[2], ringOffset + t[1]);
        else idx.push(ringOffset + t[0], ringOffset + t[1], ringOffset + t[2]);
      }
    };
    cap(0, rings[0], true);
    cap((n - 1) * m, rings[n - 1], false);
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  let vol = 0;
  const P = g.getAttribute("position");
  const I = g.getIndex()!;
  const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  for (let k = 0; k < I.count; k += 3) {
    va.fromBufferAttribute(P, I.getX(k));
    vb.fromBufferAttribute(P, I.getX(k + 1));
    vc.fromBufferAttribute(P, I.getX(k + 2));
    vol += va.dot(vb.clone().cross(vc)) / 6;
  }
  if (vol < 0) {
    const arr = Array.from(I.array as ArrayLike<number>);
    for (let k = 0; k < arr.length; k += 3) { const t = arr[k + 1]; arr[k + 1] = arr[k + 2]; arr[k + 2] = t; }
    g.setIndex(arr);
  }
  if (flat) {
    const ni = g.toNonIndexed();
    g.dispose();
    g = ni;
  }
  g.computeVertexNormals();
  return g;
}

/** Mirror a half profile (from top centre to bottom centre, x >= 0) into a full ring. */
function mirrorProfile(half: ProfilePt[]): ProfilePt[] {
  const full: ProfilePt[] = [...half];
  for (let i = half.length - 2; i >= 1; i--) full.push([-half[i][0], half[i][1]]);
  if (signedArea2(full) < 0) full.reverse();
  return full;
}

const ringAtZ = (profile: ProfilePt[], z: number): THREE.Vector3[] =>
  profile.map(([x, y]) => new THREE.Vector3(x, y, z));

interface ShellStation {
  z: number;
  ridgeY: number;
  deckY: number;
  deckHalfW: number;
  halfW: number;
  shoulderY: number;
  sideBotY: number;
  botHalfW: number;
  botY: number;
}

function shellProfile(s: ShellStation): ProfilePt[] {
  return mirrorProfile([
    [0, s.ridgeY],
    [s.deckHalfW, s.deckY],
    [s.halfW, s.shoulderY],
    [s.halfW, s.sideBotY],
    [s.botHalfW, s.botY],
    [0, s.botY],
  ]);
}

/** Upper shell: low faceted wedge, nose brow over the recessed camera, flatter deck, chamfered shoulders. */
const UPPER_SHELL: ShellStation[] = [
  { z: -0.0890, ridgeY: 0.0300, deckY: 0.0292, deckHalfW: 0.0150, halfW: 0.0205, shoulderY: 0.0240, sideBotY: 0.0060, botHalfW: 0.0180, botY: 0.0055 },
  { z: -0.0800, ridgeY: 0.0410, deckY: 0.0398, deckHalfW: 0.0190, halfW: 0.0270, shoulderY: 0.0310, sideBotY: 0.0060, botHalfW: 0.0230, botY: 0.0055 },
  { z: -0.0660, ridgeY: 0.0515, deckY: 0.0500, deckHalfW: 0.0220, halfW: 0.0320, shoulderY: 0.0370, sideBotY: 0.0060, botHalfW: 0.0270, botY: 0.0055 },
  { z: -0.0460, ridgeY: 0.0600, deckY: 0.0582, deckHalfW: 0.0240, halfW: 0.0350, shoulderY: 0.0420, sideBotY: 0.0060, botHalfW: 0.0290, botY: 0.0055 },
  { z: -0.0200, ridgeY: 0.0635, deckY: 0.0615, deckHalfW: 0.0250, halfW: 0.0360, shoulderY: 0.0440, sideBotY: 0.0060, botHalfW: 0.0300, botY: 0.0055 },
  { z: 0.0040, ridgeY: 0.0625, deckY: 0.0605, deckHalfW: 0.0245, halfW: 0.0355, shoulderY: 0.0430, sideBotY: 0.0060, botHalfW: 0.0300, botY: 0.0055 },
  { z: 0.0200, ridgeY: 0.0580, deckY: 0.0562, deckHalfW: 0.0230, halfW: 0.0340, shoulderY: 0.0400, sideBotY: 0.0060, botHalfW: 0.0290, botY: 0.0055 },
  { z: 0.0340, ridgeY: 0.0520, deckY: 0.0505, deckHalfW: 0.0220, halfW: 0.0320, shoulderY: 0.0370, sideBotY: 0.0060, botHalfW: 0.0280, botY: 0.0055 },
];

function createUpperShellGeometry(level: 0 | 1 | 2): THREE.BufferGeometry {
  const st = level === 2 ? UPPER_SHELL.filter((_, i) => i % 2 === 0 || i === UPPER_SHELL.length - 1) : UPPER_SHELL;
  return loftProfiles(st.map((s) => ringAtZ(shellProfile(s), s.z)), true);
}

interface TrayStation { z: number; halfW: number; topY: number; chineY: number; botHalfW: number; botY: number }
const LOWER_TRAY: TrayStation[] = [
  { z: -0.0760, halfW: 0.0170, topY: -0.0090, chineY: -0.0160, botHalfW: 0.0120, botY: -0.0230 },
  { z: -0.0600, halfW: 0.0270, topY: -0.0080, chineY: -0.0200, botHalfW: 0.0190, botY: -0.0310 },
  { z: -0.0300, halfW: 0.0330, topY: -0.0075, chineY: -0.0220, botHalfW: 0.0240, botY: -0.0360 },
  { z: 0.0100, halfW: 0.0340, topY: -0.0075, chineY: -0.0220, botHalfW: 0.0250, botY: -0.0365 },
  { z: 0.0450, halfW: 0.0320, topY: -0.0075, chineY: -0.0210, botHalfW: 0.0230, botY: -0.0340 },
  { z: 0.0720, halfW: 0.0270, topY: -0.0080, chineY: -0.0190, botHalfW: 0.0190, botY: -0.0290 },
  { z: 0.0860, halfW: 0.0210, topY: -0.0090, chineY: -0.0170, botHalfW: 0.0150, botY: -0.0230 },
];
function trayProfile(s: TrayStation): ProfilePt[] {
  return mirrorProfile([
    [0, s.topY],
    [s.halfW * 0.92, s.topY],
    [s.halfW, s.chineY],
    [s.botHalfW, s.botY],
    [0, s.botY],
  ]);
}
function createLowerTrayGeometry(level: 0 | 1 | 2): THREE.BufferGeometry {
  const st = level === 2 ? LOWER_TRAY.filter((_, i) => i % 2 === 0) : LOWER_TRAY;
  return loftProfiles(st.map((s) => ringAtZ(trayProfile(s), s.z)), true);
}

/**
 * Extrude a convex polygon drawn in the (z, y) plane along X, centred on xCentre.
 * Used for side plates, cheeks, legs and feet. Flat shaded.
 */
function extrudeSideProfile(poly: ProfilePt[], thickness: number, xCentre: number): THREE.BufferGeometry {
  const rings = [xCentre - thickness / 2, xCentre + thickness / 2].map((x) =>
    poly.map(([z, y]) => new THREE.Vector3(x, y, z)),
  );
  return loftProfiles(rings, true);
}

/** Extrude a convex polygon drawn in the (x, z) plane along Y between y0 and y1. */
function extrudePlanProfile(poly: ProfilePt[], y0: number, y1: number): THREE.BufferGeometry {
  const rings = [y0, y1].map((y) => poly.map(([x, z]) => new THREE.Vector3(x, y, z)));
  return loftProfiles(rings, true);
}

/** Chamfered rectangular block (battery): octagonal plan profile extruded vertically with chamfered top/bottom edges. */
function createBatteryBlockGeometry(level: 0 | 1 | 2): THREE.BufferGeometry {
  const hw = 0.0295, zF = 0.0330, zB = 0.0890, c = 0.0055;
  const yB = 0.0058, yT = 0.0500, ch = 0.0035;
  const plan = (inset: number): ProfilePt[] => {
    const w = hw - inset, z0 = zF + inset, z1 = zB - inset, cc = Math.max(0.001, c - inset * 0.5);
    return [
      [w, z0 + cc], [w, z1 - cc], [w - cc, z1], [-w + cc, z1],
      [-w, z1 - cc], [-w, z0 + cc], [-w + cc, z0], [w - cc, z0],
    ];
  };
  const mk = (pts: ProfilePt[], y: number) => pts.map(([x, z]) => new THREE.Vector3(x, y, z));
  const rings = level === 2
    ? [mk(plan(0), yB), mk(plan(0), yT)]
    : [mk(plan(ch), yB), mk(plan(0), yB + ch), mk(plan(0), yT - ch), mk(plan(ch), yT)];
  return loftProfiles(rings, true);
}

/** Faceted arm: chamfered rectangular section swept from root to motor, kept below the blade sweep. */
function createFacetedArmGeometry(root: THREE.Vector3, tip: THREE.Vector3, level: 0 | 1 | 2): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(tip, root);
  const len = dir.length();
  const fwd = dir.clone().normalize();
  const side = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
  const stations = level === 2
    ? [{ t: 0, hw: 0.0125, hh: 0.0060 }, { t: 1, hw: 0.0090, hh: 0.0050 }]
    : [{ t: 0, hw: 0.0130, hh: 0.0062 }, { t: 0.45, hw: 0.0112, hh: 0.0058 }, { t: 1, hw: 0.0092, hh: 0.0052 }];
  const rings = stations.map((s) => {
    const c = root.clone().addScaledVector(fwd, s.t * len);
    const ch = 0.0022;
    const sect: ProfilePt[] = [
      [s.hw, s.hh - ch], [s.hw - ch, s.hh], [-s.hw + ch, s.hh], [-s.hw, s.hh - ch],
      [-s.hw, -s.hh + ch], [-s.hw + ch, -s.hh], [s.hw - ch, -s.hh], [s.hw, -s.hh + ch],
    ];
    return sect.map(([u, v]) => c.clone().addScaledVector(side, u).add(new THREE.Vector3(0, v, 0)));
  });
  return loftProfiles(rings, true);
}

// ============================================================================
// Main Builder
// ============================================================================

export function buildDjiFpv(options: DjiFpvBuildOptions = {}): DjiFpvModelHandle {
  const {
    includePointLights = false,
    initialCameraTiltDeg = DJI_FPV_SPECS.camera.defaultUpTiltDeg,
    initialLedEnabled = true,
    initialAuxLightEnabled = false,
    frontLedColor = "#2299ff",
  } = options;

  const root = new THREE.Group();
  root.name = "aircraft-dji-fpv";
  root.scale.set(1, 1, 1);

  // Owned resources for clean disposal
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const carbonTex = createCarbonWeaveTexture();
  if (carbonTex) textures.push(carbonTex);
  const polymerRoughTex = createPolymerRoughnessTexture();
  if (polymerRoughTex) textures.push(polymerRoughTex);
  const propBlurTex = createPropBlurTexture();
  if (propBlurTex) textures.push(propBlurTex);

  // Materials tuned for strong tropical sunlight (Puerto Plata Malecón)
  const canopyMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x3c3f43,
      metalness: 0.0,
      roughness: 0.74,
      envMapIntensity: 0.35,
      clearcoat: 0.0,
      clearcoatRoughness: 0.45,
      reflectivity: 0.4,
    }),
  );

  const batteryShellMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x34373c,
      metalness: 0.06,
      roughness: 0.55,
      clearcoat: 0.06,
      clearcoatRoughness: 0.5,
    }),
  );

  const carbonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a2e35,
      map: carbonTex ?? null,
      metalness: 0.14,
      roughness: 0.52,
    }),
  );

  const matteTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x22262c,
      metalness: 0.06,
      roughness: 0.64,
    }),
  );

  const rubberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x141619,
      metalness: 0.02,
      roughness: 0.88,
    }),
  );

  const motorBellMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x454b54,
      metalness: 0.84,
      roughness: 0.26,
    }),
  );

  const copperCoilMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb86b35,
      metalness: 0.88,
      roughness: 0.32,
    }),
  );

  const silverMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb9c1cc,
      metalness: 0.88,
      roughness: 0.22,
    }),
  );

  const gimbalMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x292d34,
      metalness: 0.72,
      roughness: 0.34,
    }),
  );

  const lensGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0a1020,
      metalness: 0.12,
      roughness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      reflectivity: 1.0,
    }),
  );

  const irWindowMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x1a080c,
      metalness: 0.08,
      roughness: 0.08,
      clearcoat: 0.9,
      clearcoatRoughness: 0.05,
    }),
  );

  const propBladeMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x23262a,
      metalness: 0.04,
      roughness: 0.55,
      clearcoat: 0.05,
      clearcoatRoughness: 0.25,
      transparent: true,
      opacity: 1.0,
    }),
  );

  const propHubMarkedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xced4dc,
      metalness: 0.25,
      roughness: 0.35,
    }),
  );

  const propBlurMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: propBlurTex ?? null,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const frontLedColorObj = new THREE.Color(frontLedColor);
  const frontLedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: frontLedColorObj,
      emissive: frontLedColorObj.clone(),
      emissiveIntensity: initialLedEnabled ? 2.4 : 0.0,
      roughness: 0.22,
      metalness: 0.05,
    }),
  );

  const rearLedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x35ff70,
      emissive: new THREE.Color(0x35ff70),
      emissiveIntensity: initialLedEnabled ? 2.2 : 0.0,
      roughness: 0.22,
      metalness: 0.05,
    }),
  );

  const auxLedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xeef6ff,
      emissive: new THREE.Color(0xeef6ff),
      emissiveIntensity: initialAuxLightEnabled ? 2.8 : 0.0,
      roughness: 0.18,
      metalness: 0.05,
    }),
  );

  const battLedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x35ff70,
      emissive: new THREE.Color(0x35ff70),
      emissiveIntensity: initialLedEnabled ? 1.8 : 0.0,
      roughness: 0.3,
    }),
  );

  const ledPointLights: { group: "front" | "rear" | "aux"; light: THREE.PointLight }[] = [];

  // Shared gimbal pitch pivots across LODs so setCameraTilt animates all levels
  const gimbalPitchPivots: THREE.Group[] = [];

  // Per-LOD prop pivots and blur/blade references
  interface PropInstance {
    spec: DjiFpvMotorSpec;
    pivot: THREE.Group;
    bladesGroup: THREE.Group;
    blurMesh: THREE.Mesh;
  }
  const propInstances: PropInstance[] = [];
  const allPropPivots: THREE.Object3D[] = [];

  // Canonical camera mount on root
  const cameraMount = new THREE.Object3D();
  cameraMount.name = DJI_FPV_SPECS.camera.node;
  cameraMount.position.set(DJI_FPV_SPECS.camera.positionM[0], DJI_FPV_SPECS.camera.positionM[1], -0.0955);
  root.add(cameraMount);

  // Build one LOD level
  const buildLodGroup = (level: 0 | 1 | 2): THREE.Group => {
    const g = new THREE.Group();
    g.name = `dji-fpv-lod${level}`;
    const castShadow = DJI_FPV_SPECS.lods[level].castShadow;

    const addMesh = (
      parent: THREE.Object3D,
      name: string,
      geom: THREE.BufferGeometry,
      mat: THREE.Material,
      pos?: Vec3Tuple,
      rot?: Vec3Tuple,
    ): THREE.Mesh => {
      const m = new THREE.Mesh(geom, mat);
      m.name = name;
      m.castShadow = castShadow;
      m.receiveShadow = castShadow;
      if (pos) m.position.set(pos[0], pos[1], pos[2]);
      if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
      parent.add(m);
      return m;
    };

    // 1. Faceted upper shell, lower tray, side plates and recessed nose housing (fidelity pass v2)
    const bodyGroup = new THREE.Group();
    bodyGroup.name = "fuselage";
    g.add(bodyGroup);

    addMesh(bodyGroup, "canopy_shell", trackGeom(createUpperShellGeometry(level)), canopyMat);
    addMesh(bodyGroup, "lower_chassis", trackGeom(createLowerTrayGeometry(level)), carbonMat);

    // Side frame plates joining tray and shell, kept inboard of the propeller discs' inner edges
    if (level <= 1) for (const sx of [-1, 1] as const) {
      const plate: ProfilePt[] = [
        [-0.0620, -0.0110],
        [0.0640, -0.0110],
        [0.0640, 0.0115],
        [-0.0280, 0.0130],
        [-0.0620, 0.0030],
      ];
      addMesh(
        bodyGroup,
        sx < 0 ? "side_plate_left" : "side_plate_right",
        trackGeom(extrudeSideProfile(plate, 0.0055, sx * 0.0210)),
        matteTrimMat,
      );
    }

    // Lower side skirts: close the flank under the shell overhang, kept below the blade band
    for (const sx of [-1, 1] as const) {
      const skirt: ProfilePt[] = [
        [-0.0740, -0.0200],
        [0.0800, -0.0200],
        [0.0800, -0.0062],
        [-0.0500, -0.0062],
        [-0.0740, -0.0120],
      ];
      addMesh(
        bodyGroup,
        sx < 0 ? "side_skirt_left" : "side_skirt_right",
        trackGeom(extrudeSideProfile(skirt, 0.0300, sx * 0.0190)),
        matteTrimMat,
      );
    }

    // Mid-body outer flanks: close the blade-band slot only where no propeller disc reaches the outer skin
    for (const sx of [-1, 1] as const) {
      const flank: ProfilePt[] = [
        [-0.0420, -0.0085],
        [0.0420, -0.0085],
        [0.0420, 0.0070],
        [-0.0420, 0.0070],
      ];
      addMesh(
        bodyGroup,
        sx < 0 ? "mid_flank_left" : "mid_flank_right",
        trackGeom(extrudeSideProfile(flank, 0.0120, sx * 0.0300)),
        canopyMat,
      );
    }

    // Blade-band side fillers: stepped outer panels that close the slot between the upper shell
    // (bottom y = 5.5 mm) and the lower skirts (top y = -6.2 mm). Each step stays inboard of the
    // propeller swept cylinders (limit shrinks toward the nose and tail).
    if (level <= 1) {
      const steps: Array<[number, number, number]> = [
        // z0, z1, outer half-width
        [-0.0720, -0.0660, 0.0238],
        [-0.0660, -0.0580, 0.0250],
        [-0.0580, -0.0500, 0.0278],
        [-0.0500, -0.0420, 0.0302],
        [0.0420, 0.0500, 0.0302],
        [0.0500, 0.0580, 0.0278],
        [0.0580, 0.0660, 0.0250],
        [0.0660, 0.0740, 0.0238],
      ];
      steps.forEach(([z0, z1, xo], i) => {
        for (const sx of [-1, 1] as const) {
          const xi = 0.0180;
          const w = xo - xi;
          const geom = trackGeom(new THREE.BoxGeometry(w, 0.0126, z1 - z0));
          addMesh(
            bodyGroup,
            (sx < 0 ? "blade_band_fill_left_" : "blade_band_fill_right_") + i,
            geom,
            canopyMat,
            [sx * (xi + w / 2), -0.0004, (z0 + z1) / 2],
          );
        }
      });
    }

    // Battery recess: side cheeks above the blade band and a rear skirt below it, so the battery reads as seated in the body
    for (const sx of [-1, 1] as const) {
      const cheekB: ProfilePt[] = [
        [0.0300, 0.0056],
        [0.0885, 0.0056],
        [0.0885, 0.0435],
        [0.0520, 0.0465],
        [0.0340, 0.0440],
        [0.0300, 0.0300],
      ];
      const cheekBLod2: ProfilePt[] = [
        [0.0300, 0.0056],
        [0.0885, 0.0056],
        [0.0885, 0.0435],
        [0.0340, 0.0440],
      ];
      addMesh(
        bodyGroup,
        sx < 0 ? "battery_cheek_left" : "battery_cheek_right",
        trackGeom(extrudeSideProfile(level === 2 ? cheekBLod2 : cheekB, 0.0050, sx * 0.0315)),
        canopyMat,
      );
    }
    {
      const rearSkirt: ProfilePt[] = [
        [0.0400, -0.0240],
        [0.0885, -0.0240],
        [0.0885, -0.0056],
        [0.0400, -0.0056],
      ];
      addMesh(bodyGroup, "rear_battery_skirt", trackGeom(extrudeSideProfile(rearSkirt, 0.0640, 0)), carbonMat);
    }

    // Battery seat bridge: fills the notch between the canopy's rear face (z = 34 mm) and the battery top,
    // so the battery reads as seated in a recess rather than stacked behind the shell. Above the blade band.
    if (level <= 1) {
      const bridge: ProfilePt[] = [
        [0.0180, 0.0400],
        [0.0360, 0.0400],
        [0.0360, 0.0505],
        [0.0260, 0.0535],
        [0.0180, 0.0520],
      ];
      addMesh(bodyGroup, "battery_seat_bridge", trackGeom(extrudeSideProfile(bridge, 0.0560, 0)), canopyMat);
    }

    // Rear battery saddle: narrower than the gap between the rear propeller discs, carries the battery down into the body
    {
      const saddle: ProfilePt[] = [
        [0.0360, -0.0220],
        [0.0860, -0.0220],
        [0.0860, 0.0080],
        [0.0360, 0.0080],
      ];
      addMesh(bodyGroup, "battery_saddle", trackGeom(extrudeSideProfile(saddle, 0.0440, 0)), carbonMat);
    }

    // Recessed nose camera housing: side cheeks + lower chin, front faces at z = -0.0890 m
    if (level <= 1) {
      const cheek: ProfilePt[] = [
        [-0.0890, -0.0075],
        [-0.0660, -0.0090],
        [-0.0640, 0.0150],
        [-0.0890, 0.0165],
      ];
      for (const sx of [-1, 1] as const) {
        addMesh(
          bodyGroup,
          sx < 0 ? "nose_cheek_left" : "nose_cheek_right",
          trackGeom(extrudeSideProfile(cheek, 0.0040, sx * 0.0175)),
          matteTrimMat,
        );
      }
      const chin = trackGeom(new THREE.BoxGeometry(0.0390, 0.0040, 0.0210));
      addMesh(bodyGroup, "nose_chin", chin, carbonMat, [0, -0.0095, -0.0785]);
    }

    // Forward Vision System stereo lenses on the nose brow (above the camera bay)
    if (level <= 1) {
      const fwdLensGeom = trackGeom(new THREE.CylinderGeometry(0.0040, 0.0040, 0.0035, level === 0 ? 12 : 8));
      fwdLensGeom.rotateX(Math.PI / 2);
      for (const sx of [-1, 1] as const) {
        addMesh(
          bodyGroup,
          sx < 0 ? "forward_vision_left" : "forward_vision_right",
          fwdLensGeom,
          lensGlassMat,
          [sx * 0.0105, 0.0245, -0.0872],
        );
      }
    }

    // Side cooling vents: dark slotted recesses on the shell shoulders (LOD0)
    if (level === 0) {
      const slotGeom = trackGeom(new THREE.BoxGeometry(0.0016, 0.0022, 0.0125));
      for (const sx of [-1, 1] as const) {
        for (let k = 0; k < 4; k++) {
          addMesh(
            bodyGroup,
            (sx < 0 ? "side_vent_left_" : "side_vent_right_") + k,
            slotGeom,
            rubberMat,
            [sx * 0.0352, 0.0330, -0.0300 + k * 0.0042],
            [0, 0, sx * 0.55],
          );
        }
      }
    }

    // Downward Vision System & IR Sensing window on the belly (LOD0)
    if (level === 0) {
      const downLensGeom = trackGeom(new THREE.CylinderGeometry(0.0038, 0.0038, 0.0025, 10));
      for (const sx of [-1, 1] as const) {
        addMesh(
          bodyGroup,
          sx < 0 ? "downward_vision_left" : "downward_vision_right",
          downLensGeom,
          lensGlassMat,
          [sx * 0.012, -0.0368, -0.014],
        );
      }
      const irGeom = trackGeom(new THREE.BoxGeometry(0.014, 0.002, 0.009));
      addMesh(bodyGroup, "downward_ir_sensor", irGeom, irWindowMat, [0, -0.0370, -0.001]);
    }

    // 2. Rear top Intelligent Flight Battery: distinct chamfered rectangular block, tail at z = +0.0890 m
    const batteryGroup = new THREE.Group();
    batteryGroup.name = "battery_pack";
    g.add(batteryGroup);
    addMesh(batteryGroup, "battery_body", trackGeom(createBatteryBlockGeometry(level)), batteryShellMat);

    if (level <= 1) {
      // Battery compartment rails on the rear deck, either side of the block
      const railGeom = trackGeom(new THREE.BoxGeometry(0.0040, 0.0060, 0.0500));
      for (const sx of [-1, 1] as const) {
        addMesh(batteryGroup, sx < 0 ? "battery_rail_left" : "battery_rail_right", railGeom, matteTrimMat, [sx * 0.0265, -0.0125, 0.0600]);
      }
    }
    if (level === 0) {
      // Side battery latch buckles
      const buckleGeom = trackGeom(new THREE.BoxGeometry(0.0035, 0.0160, 0.0130));
      for (const sx of [-1, 1] as const) {
        addMesh(
          batteryGroup,
          sx < 0 ? "battery_buckle_left" : "battery_buckle_right",
          buckleGeom,
          matteTrimMat,
          [sx * 0.0305, 0.0290, 0.0620],
        );
      }
      // Rear face: power button + 4 battery-level LED pips, plus the power lead loop below
      const btnGeom = trackGeom(new THREE.BoxGeometry(0.0090, 0.0090, 0.0020));
      addMesh(batteryGroup, "battery_power_button", btnGeom, matteTrimMat, [-0.0090, 0.0300, 0.0895]);

      const pipGeom = trackGeom(new THREE.BoxGeometry(0.0026, 0.0016, 0.0015));
      for (let p = 0; p < 4; p++) {
        const px = 0.0005 + p * 0.0042;
        addMesh(batteryGroup, "battery_led_" + p, pipGeom, battLedMat, [px, 0.0300, 0.0895]);
      }

      const cableCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.012, 0.012, 0.086),
        new THREE.Vector3(0.020, -0.004, 0.090),
        new THREE.Vector3(0.019, -0.014, 0.078),
        new THREE.Vector3(0.012, -0.012, 0.070),
      ]);
      const cableGeom = trackGeom(new THREE.TubeGeometry(cableCurve, 10, 0.0024, 6, false));
      // power lead loop omitted: it read as a stray handle behind the battery
    }

    // 3. Single-Axis Tilt Gimbal & Camera Assembly
    const gimbalGroup = new THREE.Group();
    gimbalGroup.name = "gimbal_assembly";
    gimbalGroup.position.set(0, 0.008, -0.080);
    g.add(gimbalGroup);

    // Fixed side yoke arms attached to nose bay
    if (level <= 1) {
      const yokeArmGeom = trackGeom(new THREE.BoxGeometry(0.0035, 0.018, 0.014));
      for (const sx of [-1, 1] as const) {
        addMesh(
          gimbalGroup,
          sx < 0 ? "gimbal_yoke_left" : "gimbal_yoke_right",
          yokeArmGeom,
          gimbalMetalMat,
          [sx * 0.0155, 0.002, 0.006],
        );
      }
      if (level === 0) {
        const motorDrumGeom = trackGeom(new THREE.CylinderGeometry(0.0052, 0.0052, 0.005, 12));
        motorDrumGeom.rotateZ(Math.PI / 2);
        addMesh(gimbalGroup, "gimbal_tilt_motor", motorDrumGeom, motorBellMat, [0.016, 0, 0.001]);
      }
    }

    // Pitch-axis rotating camera housing
    const pitchPivot = new THREE.Group();
    pitchPivot.name = "gimbal_pitch_pivot";
    pitchPivot.rotation.x = THREE.MathUtils.degToRad(initialCameraTiltDeg);
    gimbalGroup.add(pitchPivot);
    gimbalPitchPivots.push(pitchPivot);

    const camBodyGeom = trackGeom(new THREE.BoxGeometry(0.025, 0.022, 0.018));
    addMesh(pitchPivot, "camera_body", camBodyGeom, gimbalMetalMat, [0, 0, 0.002]);

    const barrelSegs = level === 0 ? 18 : level === 1 ? 12 : 8;
    const lensBarrelGeom = trackGeom(new THREE.CylinderGeometry(0.0095, 0.0102, 0.010, barrelSegs));
    lensBarrelGeom.rotateX(Math.PI / 2);
    addMesh(pitchPivot, "camera_lens_barrel", lensBarrelGeom, matteTrimMat, [0, 0, -0.006]);

    // Front convex multi-coated lens glass (sits cleanly at local z = -0.009 -> world z ≈ -0.089 m)
    const glassGeom = trackGeom(
      new THREE.SphereGeometry(0.0082, barrelSegs, level === 0 ? 10 : level === 1 ? 6 : 3, 0, Math.PI * 2, 0, Math.PI * 0.42),
    );
    glassGeom.rotateX(-Math.PI / 2);
    addMesh(pitchPivot, "camera_lens_glass", glassGeom, lensGlassMat, [0, 0, -0.0055]);

    // 4. Four Swept Arms, Motor Pods, Motors, and AC-PROP-01 Propellers
    const armsGroup = new THREE.Group();
    armsGroup.name = "arms";
    g.add(armsGroup);

    const motorsGroup = new THREE.Group();
    motorsGroup.name = "motors";
    g.add(motorsGroup);

    const propsGroup = new THREE.Group();
    propsGroup.name = "propellers";
    g.add(propsGroup);

    const propSegs = level === 0 ? 10 : level === 1 ? 5 : 2;
    const hubR = DJI_FPV_SPECS.propDiameterM * DJI_FPV_SPECS.propHubRatio;
    const tipR = DJI_FPV_SPECS.propDiameterM * 0.5;
    const motorSegs = level === 0 ? 18 : level === 1 ? 10 : 6;

    // Pre-create reusable per-LOD motor geometries
    const podGeom = trackGeom(new THREE.CylinderGeometry(0.0155, 0.014, 0.012, motorSegs));
    const bellGeom = trackGeom(new THREE.CylinderGeometry(0.0138, 0.0138, 0.011, motorSegs));
    const coilGeom = trackGeom(new THREE.CylinderGeometry(0.0118, 0.0118, 0.0065, Math.max(6, motorSegs - 4)));
    const capGeom = trackGeom(new THREE.CylinderGeometry(0.0055, 0.007, 0.004, Math.max(6, motorSegs - 4)));
    const hubGeom = trackGeom(new THREE.CylinderGeometry(hubR * 0.72, hubR, 0.0075, level === 0 ? 16 : level === 1 ? 10 : 6));
    const markRingGeom = trackGeom(new THREE.TorusGeometry(hubR * 0.76, 0.0012, 6, level === 0 ? 14 : 8));
    markRingGeom.rotateX(Math.PI / 2);
    const blurDiscGeom = trackGeom(new THREE.RingGeometry(hubR, tipR, level === 0 ? 32 : level === 1 ? 20 : 12));
    blurDiscGeom.rotateX(-Math.PI / 2);

    // Sleek rounded outer motor-pod fairing reaching x = ±0.1160 m (exact 232 mm width without props!)
    const bumperGeom = trackGeom(
      level === 2
        ? new THREE.BoxGeometry(0.018, 0.010, 0.014)
        : new THREE.CylinderGeometry(0.0065, 0.0055, 0.010, level === 0 ? 12 : 8).scale(1.6, 1.0, 1.15),
    );

    for (const motor of DJI_FPV_SPECS.motors) {
      const [mx, my, mz] = motor.positionM;
      const sx = mx >= 0 ? 1 : -1;
      const sz = mz >= 0 ? 1 : -1;
      const armRoot = new THREE.Vector3(sx * 0.026, -0.0155, sz * (sz < 0 ? 0.030 : 0.036));
      const armTip = new THREE.Vector3(mx, -0.0165, mz);

      const armGeom = trackGeom(createFacetedArmGeometry(armRoot, armTip, level));
      addMesh(armsGroup, `arm_${motor.label.toLowerCase()}`, armGeom, level === 0 ? carbonMat : matteTrimMat);

      // Outer motor pod aerodynamic fairing extending to x = ±0.1160 m (radius_x = 0.0104 m)
      addMesh(
        armsGroup,
        `motor_bumper_${motor.label.toLowerCase()}`,
        bumperGeom,
        matteTrimMat,
        [mx + sx * 0.01403, -0.0175, mz],
      );

      // Motor pod base + stator + outrunner bell
      const motorNode = new THREE.Group();
      motorNode.name = `motor_${motor.motorIndex}`;
      motorNode.position.set(mx, my, mz);
      motorsGroup.add(motorNode);

      addMesh(motorNode, `motor_${motor.motorIndex}_pod`, podGeom, matteTrimMat, [0, -0.0185, 0]);
      if (level === 0) {
        addMesh(motorNode, `motor_${motor.motorIndex}_stator`, coilGeom, copperCoilMat, [0, -0.0125, 0]);
      }
      addMesh(motorNode, `motor_${motor.motorIndex}_bell`, bellGeom, motorBellMat, [0, -0.0115, 0]);
      if (level <= 1) {
        addMesh(motorNode, `motor_${motor.motorIndex}_shaft`, capGeom, silverMetalMat, [0, -0.0078, 0]);
      }

      // Propeller pivot at Y = 0
      const pivot = new THREE.Group();
      pivot.name = motor.node;
      pivot.position.set(mx, my, mz);
      pivot.rotation.y = motor.restAngleRad;
      propsGroup.add(pivot);
      allPropPivots.push(pivot);

      // Separate hub cylinder (AC-PROP-01)
      addMesh(pivot, `${motor.node}-hub`, hubGeom, matteTrimMat, [0, 0.001, 0]);
      if (motor.markedHub && level <= 1) {
        addMesh(pivot, `${motor.node}-mark`, markRingGeom, propHubMarkedMat, [0, 0.0046, 0]);
      }

      // 3 radial blades (AC-PROP-01), starting at h and ending at D/2
      const bladesGroup = new THREE.Group();
      bladesGroup.name = `${motor.node}-blades`;
      pivot.add(bladesGroup);

      for (let b = 0; b < DJI_FPV_SPECS.propBlades; b++) {
        const angleRad = (b * Math.PI * 2) / DJI_FPV_SPECS.propBlades;
        const bladeGeom = trackGeom(
          createPropBladeGeometry(DJI_FPV_SPECS.propDiameterM, angleRad, motor.direction, propSegs),
        );
        addMesh(bladesGroup, `${motor.node}-blade-${b}`, bladeGeom, propBladeMat);
      }

      // Transparent annular motion-blur disc (hidden when stopped)
      const blurMesh = new THREE.Mesh(blurDiscGeom, propBlurMat);
      blurMesh.name = `${motor.node}-blur`;
      blurMesh.visible = false;
      blurMesh.castShadow = false;
      blurMesh.receiveShadow = false;
      pivot.add(blurMesh);

      propInstances.push({ spec: motor, pivot, bladesGroup, blurMesh });
    }

    // 5. Tall front landing legs (built-in antennas) under the front motors & short rear feet
    const gearGroup = new THREE.Group();
    gearGroup.name = "landing_gear";
    g.add(gearGroup);

    for (const sx of [-1, 1] as const) {
      // Front leg: blade-like antenna leg, swept slightly backward toward the foot
      const leg: ProfilePt[] = [
        [-0.0940, -0.0185],
        [-0.0560, -0.0195],
        [-0.0520, -0.0330],
        [-0.0560, -0.0470],
        [-0.0640, -0.0585],
        [-0.0710, -0.0635],
        [-0.0830, -0.0635],
        [-0.0900, -0.0560],
        [-0.0945, -0.0400],
      ];
      const legLod2: ProfilePt[] = [
        [-0.0940, -0.0185],
        [-0.0560, -0.0195],
        [-0.0530, -0.0400],
        [-0.0710, -0.0635],
        [-0.0830, -0.0635],
        [-0.0945, -0.0400],
      ];
      addMesh(gearGroup, sx < 0 ? "landing_gear_fl" : "landing_gear_fr", trackGeom(extrudeSideProfile(level === 2 ? legLod2 : leg, 0.0120, sx * 0.0925)), matteTrimMat);
      if (level <= 1) {
        const footGeom = trackGeom(new THREE.BoxGeometry(0.0110, 0.0025, 0.0170));
        addMesh(gearGroup, sx < 0 ? "landing_foot_fl" : "landing_foot_fr", footGeom, rubberMat, [sx * 0.0925, -0.06225, -0.0745]);
      }

      // Short rear feet under the rear lower chassis
      const rearFoot: ProfilePt[] = [
        [0.0400, -0.0300],
        [0.0560, -0.0300],
        [0.0540, -0.0625],
        [0.0430, -0.0625],
      ];
      addMesh(gearGroup, sx < 0 ? "landing_skid_rl" : "landing_skid_rr", trackGeom(extrudeSideProfile(rearFoot, 0.0070, sx * 0.0250)), matteTrimMat);
      if (level <= 1) {
        const rearPad = trackGeom(new THREE.BoxGeometry(0.0090, 0.0025, 0.0140));
        addMesh(gearGroup, sx < 0 ? "landing_foot_rl" : "landing_foot_rr", rearPad, rubberMat, [sx * 0.0250, -0.06225, 0.0485]);
      }
    }

    // 6. LEDs (Front Orientation, Front Frame Arm Bars, Rear Status Indicators, Bottom Aux)
    const ledsGroup = new THREE.Group();
    ledsGroup.name = "leds";
    g.add(ledsGroup);

    const frontLedGeom = trackGeom(new THREE.BoxGeometry(0.010, 0.0045, 0.005));
    const armLedGeom = trackGeom(new THREE.BoxGeometry(0.024, 0.0032, 0.0032));
    const rearLedGeom = trackGeom(new THREE.BoxGeometry(0.012, 0.0038, 0.0045));
    const auxLedGeom = trackGeom(new THREE.CylinderGeometry(0.004, 0.004, 0.002, 10));

    const ledVisualPos = (led: DjiFpvLedSpec): Vec3Tuple => {
      const sx: number = led.positionM[0] >= 0 ? 1 : -1;
      if (led.name.startsWith("front_")) return [sx * 0.0925, -0.0330, -0.0812];
      if (led.name.startsWith("rear_")) return [sx * 0.0700, -0.0125, 0.0935];
      return led.positionM;
    };

    for (const led of DJI_FPV_SPECS.leds) {
      const ledPos = ledVisualPos(led);
      if (led.name === "bottom_aux") {
        if (level <= 1) {
          addMesh(ledsGroup, led.node, auxLedGeom, auxLedMat, led.positionM);
        }
      } else if (led.name.startsWith("front_")) {
        addMesh(ledsGroup, led.node, frontLedGeom, frontLedMat, ledPos);
      } else if (led.name.startsWith("arm_front_")) {
        if (level <= 1) {
          const sx = led.positionM[0] >= 0 ? 1 : -1;
          addMesh(ledsGroup, led.node, armLedGeom, frontLedMat, led.positionM, [0, sx * 0.72, 0]);
        }
      } else if (led.name.startsWith("rear_")) {
        const sx = led.positionM[0] >= 0 ? 1 : -1;
        addMesh(ledsGroup, led.node, rearLedGeom, rearLedMat, ledPos, [0, sx * -0.72, 0]);
      }
    }

    return g;
  };

  const lod0 = buildLodGroup(0);
  const lod1 = buildLodGroup(1);
  const lod2 = buildLodGroup(2);
  const lodGroups: [THREE.Group, THREE.Group, THREE.Group] = [lod0, lod1, lod2];

  const lod = new THREE.LOD();
  lod.name = "airframe-lod";
  lod.addLevel(lod0, DJI_FPV_SPECS.lods[0].distanceM);
  lod.addLevel(lod1, DJI_FPV_SPECS.lods[1].distanceM);
  lod.addLevel(lod2, DJI_FPV_SPECS.lods[2].distanceM);
  root.add(lod);

  // Optional PointLights on root (off by default)
  if (includePointLights) {
    const flLight = new THREE.PointLight(frontLedColorObj, initialLedEnabled ? 0.004 : 0, 0.12, 2);
    flLight.position.set(-0.09157, -0.014, -0.098);
    root.add(flLight);
    ledPointLights.push({ group: "front", light: flLight });

    const frLight = new THREE.PointLight(frontLedColorObj, initialLedEnabled ? 0.004 : 0, 0.12, 2);
    frLight.position.set(0.09157, -0.014, -0.098);
    root.add(frLight);
    ledPointLights.push({ group: "front", light: frLight });

    const rearLight = new THREE.PointLight(0x35ff70, initialLedEnabled ? 0.003 : 0, 0.12, 2);
    rearLight.position.set(0, -0.01, 0.08);
    root.add(rearLight);
    ledPointLights.push({ group: "rear", light: rearLight });

    const auxLight = new THREE.PointLight(0xeef6ff, initialAuxLightEnabled ? 0.01 : 0, 0.3, 2);
    auxLight.position.set(0, -0.042, 0.008);
    root.add(auxLight);
    ledPointLights.push({ group: "aux", light: auxLight });
  }

  const clampTilt = (deg: number) =>
    Math.max(DJI_FPV_SPECS.camera.minTiltDeg, Math.min(DJI_FPV_SPECS.camera.maxTiltDeg, deg));

  const setCameraTilt = (deg: number): void => {
    const clamped = clampTilt(deg);
    const rad = THREE.MathUtils.degToRad(clamped);
    cameraMount.rotation.x = rad;
    for (const p of gimbalPitchPivots) p.rotation.x = rad;
  };
  setCameraTilt(initialCameraTiltDeg);

  const applySpinFraction = (inst: PropInstance, fraction: number, dt: number): void => {
    const f = Math.max(0, Math.min(1, fraction));
    const visualSpeed = f * 260;
    if (f > 0 && dt > 0) {
      inst.pivot.rotation.y += inst.spec.rotationSign * visualSpeed * dt;
    }
    inst.bladesGroup.visible = f < 0.35;
    inst.blurMesh.visible = f >= 0.15;
  };

  const updateCrossfadeMaterials = (maxFraction: number): void => {
    const f = Math.max(0, Math.min(1, maxFraction));
    if (f < 0.15) {
      propBladeMat.opacity = 1.0;
      propBlurMat.opacity = 0.0;
    } else if (f <= 0.35) {
      const t = (f - 0.15) / 0.20;
      propBladeMat.opacity = 1.0 - t;
      propBlurMat.opacity = 0.65 * t;
    } else {
      propBladeMat.opacity = 0.0;
      propBlurMat.opacity = 0.65 + 0.25 * Math.min(1, (f - 0.35) / 0.65);
    }
  };

  const setPropRpm = (rpmFraction: number, dt: number): void => {
    const f = Math.max(0, Math.min(1, rpmFraction));
    updateCrossfadeMaterials(f);
    for (const inst of propInstances) applySpinFraction(inst, f, dt);
  };

  const updateMotors = (omegaRadS: readonly [number, number, number, number], dt: number): void => {
    let maxF = 0;
    for (let i = 0; i < 4; i++) {
      const f = Math.max(0, Math.min(1, Math.abs(omegaRadS[i]) / DJI_FPV_SPECS.maxOmegaRadS));
      if (f > maxF) maxF = f;
    }
    updateCrossfadeMaterials(maxF);
    for (const inst of propInstances) {
      const f = Math.max(0, Math.min(1, Math.abs(omegaRadS[inst.spec.motorIndex]) / DJI_FPV_SPECS.maxOmegaRadS));
      applySpinFraction(inst, f, dt);
    }
  };

  const resetPropAngles = (): void => {
    updateCrossfadeMaterials(0);
    for (const inst of propInstances) {
      inst.pivot.rotation.y = inst.spec.restAngleRad;
      inst.bladesGroup.visible = true;
      inst.blurMesh.visible = false;
    }
  };

  const setLedsEnabled = (enabled: boolean): void => {
    frontLedMat.emissiveIntensity = enabled ? 2.4 : 0.0;
    rearLedMat.emissiveIntensity = enabled ? 2.2 : 0.0;
    battLedMat.emissiveIntensity = enabled ? 1.8 : 0.0;
    for (const pl of ledPointLights) {
      if (pl.group === "front") pl.light.intensity = enabled ? 0.12 : 0;
      if (pl.group === "rear") pl.light.intensity = enabled ? 0.1 : 0;
    }
  };

  const setAuxLightEnabled = (enabled: boolean): void => {
    auxLedMat.emissiveIntensity = enabled ? 2.8 : 0.0;
    for (const pl of ledPointLights) {
      if (pl.group === "aux") pl.light.intensity = enabled ? 0.25 : 0;
    }
  };

  const setFrontLedColor = (color: string | number): void => {
    const c = new THREE.Color(color);
    frontLedMat.color.copy(c);
    frontLedMat.emissive.copy(c);
    for (const pl of ledPointLights) {
      if (pl.group === "front") pl.light.color.copy(c);
    }
  };

  const setForcedLod = (level: 0 | 1 | 2 | null): void => {
    if (level === null) {
      lod.autoUpdate = true;
      for (const g of lodGroups) g.visible = true;
    } else {
      lod.autoUpdate = false;
      lodGroups.forEach((g, idx) => {
        g.visible = idx === level;
      });
    }
  };

  const countGroupTriangles = (group: THREE.Object3D): number => {
    let tris = 0;
    group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.name.endsWith("-blur")) return;
      const geom = obj.geometry;
      if (geom.index) tris += geom.index.count / 3;
      else {
        const pos = geom.getAttribute("position");
        if (pos) tris += pos.count / 3;
      }
    });
    return Math.round(tris);
  };

  const getTriangleCounts = () => ({
    lod0: countGroupTriangles(lod0),
    lod1: countGroupTriangles(lod1),
    lod2: countGroupTriangles(lod2),
  });

  const measureBounds = (opts?: { includeProps?: boolean; lodLevel?: 0 | 1 | 2 }): DjiFpvBounds => {
    const includeProps = opts?.includeProps ?? true;
    const lodLevel = opts?.lodLevel ?? 0;
    const target = lodGroups[lodLevel];

    const savedVis = new Map<THREE.Object3D, boolean>();
    target.traverse((obj) => {
      if (obj.name.endsWith("-blur")) {
        savedVis.set(obj, obj.visible);
        obj.visible = false;
      } else if (!includeProps && obj.name === "propellers") {
        savedVis.set(obj, obj.visible);
        obj.visible = false;
      }
    });

    target.updateWorldMatrix(true, true);
    const box = new THREE.Box3();
    target.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      let cur: THREE.Object3D | null = obj;
      while (cur) {
        if (!cur.visible) return;
        if (cur === target) break;
        cur = cur.parent;
      }
      const geom = obj.geometry;
      if (!geom.boundingBox) geom.computeBoundingBox();
      if (geom.boundingBox) {
        box.union(geom.boundingBox.clone().applyMatrix4(obj.matrixWorld));
      }
    });

    for (const [obj, vis] of savedVis.entries()) obj.visible = vis;

    const size = new THREE.Vector3();
    box.getSize(size);
    return {
      widthM: size.x,
      heightM: size.y,
      lengthM: size.z,
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
    };
  };

  const dispose = (): void => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
  };

  return {
    root,
    lod,
    lodGroups,
    propPivots: allPropPivots,
    cameraMount,
    setPropRpm,
    updateMotors,
    resetPropAngles,
    setLedsEnabled,
    setAuxLightEnabled,
    setFrontLedColor,
    setCameraTilt,
    setForcedLod,
    getTriangleCounts,
    measureBounds,
    dispose,
  };
}

export function createDjiFpvGroup(options?: DjiFpvBuildOptions): THREE.Group {
  return buildDjiFpv(options).root;
}
