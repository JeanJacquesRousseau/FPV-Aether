
import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { Document, NodeIO, type Material as GltfMaterial } from "@gltf-transform/core";

// ---------------------------------------------------------------------------
// 1. Coordinate Frame & Constants
// ---------------------------------------------------------------------------
// Origin: mtl-olympic-stadium spawn ground point (locations.proposed.json)
// Local NED -> glTF 2.0 Y-up: x = +East, y = +Up (meters above 29.6 m ASL), z = -North
const ORIGIN_LAT = 45.557798;
const ORIGIN_LON = -73.551646;
const ORIGIN_ALT_M = 29.6; // AWS Terrarium z14 ground at origin
const R_LAT = 111132.92 - 559.82 * Math.cos((2 * ORIGIN_LAT * Math.PI) / 180);
const R_LON = 111412.84 * Math.cos((ORIGIN_LAT * Math.PI) / 180);

// Stadium & Tower axis from OSM funicular way/1457567082:
// Azimuth of +v (toward Tower base, NNW) is -11.3 deg from True North
const AXIS_DEG = -11.3;
const AXIS_RAD = (AXIS_DEG * Math.PI) / 180;
const COS_A = Math.cos(AXIS_RAD);
const SIN_A = Math.sin(AXIS_RAD);

// Stadium center from OSM way/108505523
const STADIUM_CN = 11.3;
const STADIUM_CE = 0.5;

function latLonToNE(lat: number, lon: number): [number, number] {
  return [(lat - ORIGIN_LAT) * R_LAT, (lon - ORIGIN_LON) * R_LON];
}

function neToGltf(n: number, e: number, y: number): [number, number, number] {
  return [e, y, -n];
}

// Stadium-local (u = right/ENE, v = along-axis toward Tower NNW, y = Up) -> glTF (x, y, z)
function stadiumToGltf(u: number, v: number, y: number): [number, number, number] {
  const n = STADIUM_CN + v * COS_A - u * SIN_A;
  const e = STADIUM_CE + v * SIN_A + u * COS_A;
  return [e, y, -n];
}

// ---------------------------------------------------------------------------
// 2. Load Real OSM Footprints
// ---------------------------------------------------------------------------
const OSM_PATH = "/workspace/fpv-sim/olympic-stadium/data/osm-olympic-park.json";
const osmRaw = JSON.parse(fs.readFileSync(OSM_PATH, "utf8"));
const osmNodes = new Map<number, [number, number]>();
const osmWays = new Map<number, { nodes: number[]; tags: Record<string, string> }>();
for (const el of osmRaw.elements) {
  if (el.type === "node") osmNodes.set(el.id, [el.lat, el.lon]);
  else if (el.type === "way") osmWays.set(el.id, { nodes: el.nodes || [], tags: el.tags || {} });
}

function getWayNE(wayId: number): [number, number][] {
  const w = osmWays.get(wayId);
  if (!w) throw new Error(`OSM way/${wayId} not found in ${OSM_PATH}`);
  const pts: [number, number][] = [];
  for (const nid of w.nodes) {
    const ll = osmNodes.get(nid);
    if (ll) pts.push(latLonToNE(ll[0], ll[1]));
  }
  // Drop duplicate closing point if present
  if (pts.length > 1) {
    const first = pts[0], last = pts[pts.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.05) pts.pop();
  }
  return pts;
}

// Ensure CCW winding in (E, -N) = (x, z) plane (looking from +Y down, wait: in Three.js Shape 2D (x, y) -> extruded along +Z then rotated X by -PI/2 maps (x, y, z) -> (x, z, -y), so (x=E, y=N) maps to (x=E, y_3d=h, z=-N)!)
function polygonSignedArea2D(pts: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return 0.5 * a;
}

// ---------------------------------------------------------------------------
// 3. Lightweight Mesh Builder (Accumulates Indexed Triangles by Material)
// ---------------------------------------------------------------------------
type MatKey =
  | "concrete_warm"
  | "concrete_dark"
  | "steel_light"
  | "roof_membrane"
  | "glass_dark"
  | "metal_al"
  | "turf_green"
  | "park_ground"
  | "tree_canopy"
  | "asphalt_plaza"
  | "collision";

class MeshBucket {
  pos: number[] = [];
  idx: number[] = [];
  vCount = 0;

  addVertex(x: number, y: number, z: number): number {
    this.pos.push(x, y, z);
    return this.vCount++;
  }

  addTri(a: number, b: number, c: number) {
    this.idx.push(a, b, c);
  }

  addQuad(a: number, b: number, c: number, d: number) {
    this.idx.push(a, b, c, a, c, d);
  }

  addThreeGeometry(geo: THREE.BufferGeometry) {
    const nonIdx = geo.index ? geo : geo;
    const p = nonIdx.getAttribute("position");
    const base = this.vCount;
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
    }
    this.vCount += p.count;
    if (nonIdx.index) {
      const ix = nonIdx.index;
      for (let i = 0; i < ix.count; i++) this.idx.push(base + ix.getX(i));
    } else {
      for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    }
  }

  // Loft between an array of rings (each ring has same vertex count M).
  // If closedLoop = true, wraps ring[i] around M.
  addLoft(rings: [number, number, number][][], closedLoop: boolean, capStart = false, capEnd = false) {
    const R = rings.length;
    const M = rings[0].length;
    const base = this.vCount;
    for (let r = 0; r < R; r++) {
      for (let m = 0; m < M; m++) {
        const [x, y, z] = rings[r][m];
        this.addVertex(x, y, z);
      }
    }
    const segs = closedLoop ? M : M - 1;
    for (let r = 0; r < R - 1; r++) {
      for (let m = 0; m < segs; m++) {
        const mNext = (m + 1) % M;
        const a = base + r * M + m;
        const b = base + r * M + mNext;
        const c = base + (r + 1) * M + mNext;
        const d = base + (r + 1) * M + m;
        this.addQuad(a, b, c, d);
      }
    }
    if (capStart && closedLoop && M >= 3) {
      let cx = 0, cy = 0, cz = 0;
      for (const [x, y, z] of rings[0]) { cx += x; cy += y; cz += z; }
      const ci = this.addVertex(cx / M, cy / M, cz / M);
      for (let m = 0; m < M; m++) {
        const mNext = (m + 1) % M;
        this.addTri(ci, base + mNext, base + m);
      }
    }
    if (capEnd && closedLoop && M >= 3) {
      const lastOff = base + (R - 1) * M;
      let cx = 0, cy = 0, cz = 0;
      for (const [x, y, z] of rings[R - 1]) { cx += x; cy += y; cz += z; }
      const ci = this.addVertex(cx / M, cy / M, cz / M);
      for (let m = 0; m < M; m++) {
        const mNext = (m + 1) % M;
        this.addTri(ci, lastOff + m, lastOff + mNext);
      }
    }
  }

  // Extrude a 2D polygon in (N, E) from y0 to y1 into glTF Y-up
  addExtrudedNE(ptsNE: [number, number][], y0: number, y1: number) {
    if (ptsNE.length < 3) return;
    // Convert to (E, N) for THREE.Shape
    let ptsEN: [number, number][] = ptsNE.map(([n, e]) => [e, n]);
    if (polygonSignedArea2D(ptsEN) < 0) ptsEN = ptsEN.reverse();
    const shape = new THREE.Shape(ptsEN.map(([e, n]) => new THREE.Vector2(e, n)));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false });
    // Currently geo has (x=E, y=N, z=0..h). Map to glTF (x=E, y=y0+z, z=-N)
    const p = geo.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const e = p.getX(i), n = p.getY(i), h = p.getZ(i);
      p.setXYZ(i, e, y0 + h, -n);
    }
    this.addThreeGeometry(geo);
    geo.dispose();
  }

  // Add a thin tube/cable between two glTF points
  addCable(p0: [number, number, number], p1: [number, number, number], radius: number, sides = 4) {
    const v0 = new THREE.Vector3(...p0);
    const v1 = new THREE.Vector3(...p1);
    const dir = new THREE.Vector3().subVectors(v1, v0);
    const len = dir.length();
    if (len < 0.01) return;
    dir.normalize();
    const up = Math.abs(dir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const right = new THREE.Vector3().crossVectors(dir, up).normalize();
    const fwd = new THREE.Vector3().crossVectors(right, dir).normalize();
    const r0: [number, number, number][] = [];
    const r1: [number, number, number][] = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const off = new THREE.Vector3()
        .addScaledVector(right, Math.cos(a) * radius)
        .addScaledVector(fwd, Math.sin(a) * radius);
      r0.push([v0.x + off.x, v0.y + off.y, v0.z + off.z]);
      r1.push([v1.x + off.x, v1.y + off.y, v1.z + off.z]);
    }
    this.addLoft([r0, r1], true, false, false);
  }
}

class SceneCollector {
  buckets = new Map<MatKey, MeshBucket>();
  get(k: MatKey): MeshBucket {
    let b = this.buckets.get(k);
    if (!b) { b = new MeshBucket(); this.buckets.set(k, b); }
    return b;
  }
  totalTris(): number {
    let t = 0;
    for (const b of this.buckets.values()) t += b.idx.length / 3;
    return Math.round(t);
  }
}

// ---------------------------------------------------------------------------
// 4. Parametric Builders: Olympic Stadium, Montreal Tower, & Neighbours
// ---------------------------------------------------------------------------

// Tower spine curve in stadium-local (v, y) coordinates:
// Official: 165 m tall (87 m concrete + 78 m steel), leaning up to 45 deg over the bowl.
// Verified against 2015 MNS: base around v = +245 m (N=252, E=-48), summit at v = +72 m (N=82, E=-14), y = 165 m.
function towerSpine(t: number): { v: number; y: number; halfW: number; depth: number } {
  // Smooth concave Bezier curve matching the MNS profile & 0->45 deg front inclination:
  // P0 = (242, 0), P1 = (210, 62), P2 = (145, 118), P3 = (74, 165)
  const u = 1 - t;
  const v = u * u * u * 242 + 3 * u * u * t * 210 + 3 * u * t * t * 145 + t * t * t * 74;
  const y = u * u * u * 0 + 3 * u * u * t * 62 + 3 * u * t * t * 118 + t * t * t * 165;
  // Width tapers from 52m at base (straddling Sports Centre) to 28m near top
  const halfW = 26 * (1 - 0.44 * Math.pow(t, 0.85));
  // Front-to-back depth tapers from 42m at base to 16m near top
  const depth = 42 * (1 - 0.62 * Math.pow(t, 0.8));
  return { v, y, halfW, depth };
}

function buildOlympicStadium(sc: SceneCollector, lod: 0 | 1 | 2, collisionOnly = false) {
  const matConcrete: MatKey = collisionOnly ? "collision" : "concrete_warm";
  const matDark: MatKey = collisionOnly ? "collision" : "concrete_dark";
  const matRoof: MatKey = collisionOnly ? "collision" : "roof_membrane";
  const matTurf: MatKey = collisionOnly ? "collision" : "turf_green";

  // Official dimensions: outer 284 m (b=142) x 245 m (a=122.5)
  // Technical ring inner: 175 m (b=87.5) x 104 m (a=52)
  // Interior parterre: 181.6 m x 141.7 m; roof center height: 61 m
  const aOut = 122.5, bOut = 142.0;
  const aRingIn = 52.0, bRingIn = 87.5;
  const aRingOut = 66.0, bRingOut = 101.0;

  const ringSegs = lod === 0 ? 76 : lod === 1 ? 38 : 24;

  // 4A. Outer stepped elliptical plinth & bowl shell (watertight closed outer shell)
  const bowlProfiles: { scaleA: number; scaleB: number; y: number }[] = [
    { scaleA: 1.03, scaleB: 1.03, y: -2.0 },
    { scaleA: 1.02, scaleB: 1.02, y: 5.5 },
    { scaleA: 0.96, scaleB: 0.96, y: 12.0 },
    { scaleA: 0.92, scaleB: 0.92, y: 26.0 },
    { scaleA: 0.84, scaleB: 0.86, y: 38.0 },
    { scaleA: aRingOut / aOut, scaleB: bRingOut / bOut, y: 47.0 },
  ];
  const bowlRings: [number, number, number][][] = bowlProfiles.map((pr) => {
    const ring: [number, number, number][] = [];
    for (let i = 0; i < ringSegs; i++) {
      // Clockwise in (u, v) so outward normal points away from center when lofting upward
      const ang = (i / ringSegs) * Math.PI * 2;
      const u = Math.cos(ang) * aOut * pr.scaleA;
      const v = Math.sin(ang) * bOut * pr.scaleB;
      ring.push(stadiumToGltf(u, v, pr.y));
    }
    return ring;
  });
  sc.get(matConcrete).addLoft(bowlRings, true, true, false);

  // Dark glazed concourse band around exterior (LOD0/LOD1 visual only)
  if (!collisionOnly && lod <= 1) {
    const glassRings: [number, number, number][][] = [
      { s: 0.945, y: 14.0 },
      { s: 0.93, y: 24.5 },
    ].map(({ s, y }) => {
      const ring: [number, number, number][] = [];
      for (let i = 0; i < ringSegs; i++) {
        const ang = (i / ringSegs) * Math.PI * 2;
        ring.push(stadiumToGltf(Math.cos(ang) * aOut * s, Math.sin(ang) * bOut * s, y));
      }
      return ring;
    });
    sc.get("glass_dark").addLoft(glassRings, true, false, false);
  }

  // 4B. Elliptical Technical Ring ("The Big O", 175 m x 104 m inner, 468 m perimeter)
  const techRingProfiles: { a: number; b: number; y: number }[] = [
    { a: aRingOut, b: bRingOut, y: 47.0 },
    { a: aRingOut - 2, b: bRingOut - 2, y: 52.5 },
    { a: aRingIn + 2, b: bRingIn + 2, y: 52.0 },
    { a: aRingIn, b: bRingIn, y: 46.5 },
  ];
  const techRings = techRingProfiles.map((pr) => {
    const ring: [number, number, number][] = [];
    for (let i = 0; i < ringSegs; i++) {
      const ang = (i / ringSegs) * Math.PI * 2;
      ring.push(stadiumToGltf(Math.cos(ang) * pr.a, Math.sin(ang) * pr.b, pr.y));
    }
    return ring;
  });
  sc.get(matConcrete).addLoft(techRings, true, false, false);

  // 4C. 38 Cantilevered Concrete Consoles (LOD0 = all 38, LOD1 = 19, LOD2/collision = skipped for perf)
  if (!collisionOnly && lod <= 1) {
    const nConsoles = lod === 0 ? 38 : 19;
    const ribBucket = sc.get("concrete_warm");
    for (let c = 0; c < nConsoles; c++) {
      const ang = (c / nConsoles) * Math.PI * 2;
      const cosA = Math.cos(ang), sinA = Math.sin(ang);
      // Tangent direction along ellipse for rib thickness (~3.2 m wide)
      const tx = -sinA * aOut, ty = cosA * bOut;
      const tLen = Math.hypot(tx, ty);
      const tu = (tx / tLen) * 1.6;
      const tv = (ty / tLen) * 1.6;

      // 6 stations along each console rib curving out from plinth then sweeping in to the technical ring
      const stations = [
        { sOut: 1.05, sIn: 0.96, y0: 0.0, y1: 6.0 },
        { sOut: 1.04, sIn: 0.93, y0: 14.0, y1: 18.0 },
        { sOut: 1.00, sIn: 0.88, y0: 27.0, y1: 31.0 },
        { sOut: 0.90, sIn: 0.78, y0: 39.0, y1: 43.0 },
        { sOut: 0.68, sIn: 0.56, y0: 47.0, y1: 52.0 },
        { sOut: aRingIn / aOut + 0.05, sIn: aRingIn / aOut, y0: 48.0, y1: 52.5 },
      ];
      const ribRings: [number, number, number][][] = stations.map((st) => {
        const uOut = cosA * aOut * st.sOut;
        const vOut = sinA * bOut * st.sOut;
        const uIn = cosA * aOut * st.sIn;
        const vIn = sinA * bOut * st.sIn;
        return [
          stadiumToGltf(uOut - tu, vOut - tv, st.y0),
          stadiumToGltf(uOut + tu, vOut + tv, st.y0),
          stadiumToGltf(uIn + tu * 0.85, vIn + tv * 0.85, st.y1),
          stadiumToGltf(uIn - tu * 0.85, vIn - tv * 0.85, st.y1),
        ];
      });
      ribBucket.addLoft(ribRings, true, true, true);
    }
  }

  // 4D. Tensioned Membrane Roof (61 m at center, subtle ribbed dome over the 175m x 104m opening)
  const roofRadialSteps = lod === 0 ? 7 : lod === 1 ? 4 : 2;
  const roofRings: [number, number, number][][] = [];
  for (let r = 0; r < roofRadialSteps; r++) {
    const frac = 1.0 - r / roofRadialSteps; // 1.0 at ring edge -> near 0 at peak
    const a = (aRingIn + 4) * frac;
    const b = (bRingIn + 4) * frac;
    // Smooth dome from 50.5m at edge to 61.0m at center
    const baseY = 50.5 + 10.5 * (1 - frac * frac);
    const ring: [number, number, number][] = [];
    for (let i = 0; i < ringSegs; i++) {
      const ang = (i / ringSegs) * Math.PI * 2;
      // Subtle radial cable scalloping on LOD0
      const scallop = !collisionOnly && lod === 0 ? 0.55 * Math.sin(ang * 19) * frac * (1 - frac) : 0;
      ring.push(stadiumToGltf(Math.cos(ang) * a, Math.sin(ang) * b, baseY + scallop));
    }
    roofRings.push(ring);
  }
  sc.get(matRoof).addLoft(roofRings, true, false, true);

  // Dark inner field floor for completeness (LOD0 visual)
  if (!collisionOnly && lod === 0) {
    const fieldRing: [number, number, number][] = [];
    for (let i = 0; i < 32; i++) {
      const ang = (i / 32) * Math.PI * 2;
      fieldRing.push(stadiumToGltf(Math.cos(ang) * 70.8, Math.sin(ang) * 90.8, 0.5));
    }
    const tb = sc.get(matTurf);
    const ci = tb.addVertex(...stadiumToGltf(0, 0, 0.5));
    const base = tb.vCount;
    for (const pt of fieldRing) tb.addVertex(...pt);
    for (let i = 0; i < 32; i++) tb.addTri(ci, base + i, base + ((i + 1) % 32));
  }
}

function buildMontrealTower(sc: SceneCollector, lod: 0 | 1 | 2, collisionOnly = false) {
  const matConcrete: MatKey = collisionOnly ? "collision" : "concrete_warm";
  const matSteel: MatKey = collisionOnly ? "collision" : "steel_light";
  const matGlass: MatKey = collisionOnly ? "collision" : "glass_dark";
  const matDark: MatKey = collisionOnly ? "collision" : "concrete_dark";

  // Helper to create the iconic sculpted Taillibert cross-section at parameter t in [0, 1]
  // Lower 87 m (t ~ 0..0.52) = reinforced concrete; upper 78 m (t ~ 0.52..1.0) = steel caissons
  function makeSection(t: number, detailed: boolean): [number, number, number][] {
    const { v, y, halfW, depth } = towerSpine(t);
    const vFront = v - depth * 0.52;
    const vBack = v + depth * 0.48;
    if (!detailed) {
      // Clean 6-point hexagonal/sculpted closed loop for LOD2 & collision
      return [
        stadiumToGltf(-halfW * 0.7, vFront, y),
        stadiumToGltf(halfW * 0.7, vFront, y),
        stadiumToGltf(halfW, v, y),
        stadiumToGltf(halfW * 0.55, vBack, y),
        stadiumToGltf(-halfW * 0.55, vBack, y),
        stadiumToGltf(-halfW, v, y),
      ];
    }
    // 10-point sculpted Taillibert twin-ribbed section with front cable niche & dorsal funicular spine
    const nicheDepth = t > 0.35 && t < 0.88 ? depth * 0.22 : depth * 0.08;
    const spineOut = depth * 0.14;
    return [
      stadiumToGltf(-halfW * 0.72, vFront, y),
      stadiumToGltf(-halfW * 0.25, vFront + nicheDepth, y),
      stadiumToGltf(halfW * 0.25, vFront + nicheDepth, y),
      stadiumToGltf(halfW * 0.72, vFront, y),
      stadiumToGltf(halfW, v - depth * 0.05, y),
      stadiumToGltf(halfW * 0.82, vBack - depth * 0.12, y),
      stadiumToGltf(halfW * 0.24, vBack + spineOut, y),
      stadiumToGltf(-halfW * 0.24, vBack + spineOut, y),
      stadiumToGltf(-halfW * 0.82, vBack - depth * 0.12, y),
      stadiumToGltf(-halfW, v - depth * 0.05, y),
    ];
  }

  const detailed = !collisionOnly && lod <= 1;
  const stepsLower = lod === 0 ? 12 : lod === 1 ? 6 : 4;
  const stepsUpper = lod === 0 ? 10 : lod === 1 ? 5 : 3;
  const tSplit = 0.53; // ~87 m AGL (concrete -> steel transition)

  // Lower concrete shaft (0..87 m)
  const lowerRings: [number, number, number][][] = [];
  for (let i = 0; i <= stepsLower; i++) {
    const t = (i / stepsLower) * tSplit;
    lowerRings.push(makeSection(t, detailed));
  }
  sc.get(matConcrete).addLoft(lowerRings, true, true, collisionOnly);

  // Upper steel caisson shaft (87..156 m)
  const upperRings: [number, number, number][][] = [];
  for (let i = 0; i <= stepsUpper; i++) {
    const t = tSplit + (i / stepsUpper) * (0.945 - tSplit);
    upperRings.push(makeSection(t, detailed));
  }
  sc.get(matSteel).addLoft(upperRings, true, false, true);

  // Observatory (3-storey panoramic glass & steel crown at 154..165 m AGL)
  const obsBase = towerSpine(0.935);
  const obsTop = towerSpine(1.0);
  const obsSegs = lod === 0 ? 12 : 8;
  function makeObsRing(vC: number, y: number, rx: number, ry: number): [number, number, number][] {
    const ring: [number, number, number][] = [];
    for (let i = 0; i < obsSegs; i++) {
      const a = (i / obsSegs) * Math.PI * 2;
      ring.push(stadiumToGltf(Math.cos(a) * rx, vC + Math.sin(a) * ry, y));
    }
    return ring;
  }
  const vObs = (obsBase.v + obsTop.v) * 0.5 - 3.0;
  // Glazed observatory body
  sc.get(matGlass).addLoft(
    [
      makeObsRing(vObs + 2, 154.0, 17.0, 12.0),
      makeObsRing(vObs - 1, 162.8, 19.5, 14.5),
    ],
    true,
    true,
    false
  );
  // Crown roof cap at 165 m AGL
  sc.get(matSteel).addLoft(
    [
      makeObsRing(vObs - 1, 162.8, 20.5, 15.2),
      makeObsRing(vObs - 2, 165.0, 18.0, 13.0),
    ],
    true,
    false,
    true
  );

  // Dorsal funicular track & glass cabin (LOD0 only)
  if (!collisionOnly && lod === 0) {
    const railL: [number, number, number][] = [];
    const railR: [number, number, number][] = [];
    for (let i = 0; i <= 16; i++) {
      const t = 0.08 + (i / 16) * 0.86;
      const s = towerSpine(t);
      const vSpine = s.v + s.depth * 0.65;
      railL.push(stadiumToGltf(-2.6, vSpine, s.y));
      railR.push(stadiumToGltf(2.6, vSpine, s.y));
    }
    for (let i = 0; i < railL.length - 1; i++) {
      sc.get(matDark).addCable(railL[i], railL[i + 1], 0.45, 4);
      sc.get(matDark).addCable(railR[i], railR[i + 1], 0.45, 4);
    }
    // Funicular cabin midway up the dorsal spine (t = 0.62)
    const cab = towerSpine(0.62);
    const vCab = cab.v + cab.depth * 0.72;
    sc.get(matGlass).addLoft(
      [
        [
          stadiumToGltf(-3.8, vCab - 2.5, cab.y - 2.0),
          stadiumToGltf(3.8, vCab - 2.5, cab.y - 2.0),
          stadiumToGltf(3.8, vCab + 3.0, cab.y - 2.0),
          stadiumToGltf(-3.8, vCab + 3.0, cab.y - 2.0),
        ],
        [
          stadiumToGltf(-3.6, vCab - 2.5, cab.y + 3.5),
          stadiumToGltf(3.6, vCab - 2.5, cab.y + 3.5),
          stadiumToGltf(3.6, vCab + 3.0, cab.y + 3.5),
          stadiumToGltf(-3.6, vCab + 3.0, cab.y + 3.5),
        ],
      ],
      true,
      true,
      true
    );

    // 12 Suspension cables fanning from Tower upper mast down to Stadium roof & technical ring
    const anchorTop = towerSpine(0.88);
    const anchorMid = towerSpine(0.76);
    const cableAngles = [-2.55, -2.15, -1.75, -1.35, -0.95, -0.55, 0.35, 0.75, 1.15, 1.55, 1.95, 2.35];
    for (let i = 0; i < cableAngles.length; i++) {
      const ang = cableAngles[i];
      const useTop = i % 2 === 0;
      const anc = useTop ? anchorTop : anchorMid;
      const uAnc = Math.cos(ang) * 9.0;
      const p0 = stadiumToGltf(uAnc, anc.v - anc.depth * 0.45, anc.y);
      const rScale = useTop ? 0.65 : 1.0;
      const p1 = stadiumToGltf(Math.cos(ang) * 54 * rScale, Math.sin(ang) * 89 * rScale, useTop ? 58.0 : 51.5);
      sc.get(matDark).addCable(p0, p1, 0.28, 4);
    }
  }
}

function buildNeighbours(sc: SceneCollector, lod: 0 | 1 | 2, collisionOnly = false) {
  const matConcrete: MatKey = collisionOnly ? "collision" : "concrete_warm";
  const matDark: MatKey = collisionOnly ? "collision" : "concrete_dark";
  const matSteel: MatKey = collisionOnly ? "collision" : "steel_light";
  const matRoof: MatKey = collisionOnly ? "collision" : "roof_membrane";
  const matAl: MatKey = collisionOnly ? "collision" : "metal_al";
  const matTurf: MatKey = collisionOnly ? "collision" : "turf_green";
  const matPlaza: MatKey = collisionOnly ? "collision" : "asphalt_plaza";
  const matPark: MatKey = collisionOnly ? "collision" : "park_ground";
  const matTree: MatKey = collisionOnly ? "collision" : "tree_canopy";

  // 4E. Sports Centre / Olympic Pool base (OSM way/20213158) + Esplanade concrete deck
  const towerBaseNE = getWayNE(20213158);
  // Simplify polygon for LOD2/collision
  const sportsPoly = lod === 2 || collisionOnly ? towerBaseNE.filter((_, i) => i % 2 === 0) : towerBaseNE;
  sc.get(matConcrete).addExtrudedNE(sportsPoly, -2.0, 15.5);

  // Esplanade podium connecting Stadium, Tower, and Biodome (y = -1..3.5 m)
  const esplanadeNE: [number, number][] = [
    [-195, -170], [-195, 195], [140, 240], [320, 180], [340, -140], [150, -180],
  ];
  sc.get(matPlaza).addExtrudedNE(esplanadeNE, -2.0, 2.5);

  // 4F. Biodome / former Velodrome (OSM way/26699302, center ~ [N:200.2, E:154.9])
  // Distinctive Roger Taillibert organic vaulted concrete shell roof (~28.5 m AGL peak, MNS verified!)
  const biodomeNE = getWayNE(26699302);
  let bioCN = 0, bioCE = 0;
  for (const [n, e] of biodomeNE) { bioCN += n; bioCE += e; }
  bioCN /= biodomeNE.length; bioCE /= biodomeNE.length;

  // Base wall on exact OSM footprint (y = -2..11 m)
  const bioBasePoly = lod === 2 || collisionOnly ? biodomeNE.filter((_, i) => i % 3 === 0) : biodomeNE.filter((_, i) => i % 2 === 0);
  sc.get(matConcrete).addExtrudedNE(bioBasePoly, -2.0, 10.5);

  // Vaulted scalloped concrete shell roof rising to 28.5 m AGL
  const bioSegs = lod === 0 ? 36 : lod === 1 ? 20 : 12;
  const bioLayers = lod === 0 ? 6 : 3;
  const bioRings: [number, number, number][][] = [];
  for (let r = 0; r < bioLayers; r++) {
    const frac = 1.0 - r / bioLayers;
    const rx = 74 * frac;
    const ry = 66 * frac;
    const yBase = 10.5 + 18.0 * Math.pow(1 - frac * frac, 0.75);
    const ring: [number, number, number][] = [];
    for (let i = 0; i < bioSegs; i++) {
      const a = (i / bioSegs) * Math.PI * 2;
      // Rotate ~42 deg to match OSM way/26699302 axis
      const rot = (42 * Math.PI) / 180;
      const lx = Math.cos(a) * rx;
      const ly = Math.sin(a) * ry;
      const e = bioCE + lx * Math.cos(rot) - ly * Math.sin(rot);
      const n = bioCN + lx * Math.sin(rot) + ly * Math.cos(rot);
      // Iconic arched skylight ribs on LOD0/LOD1
      const rib = !collisionOnly && lod <= 1 ? 1.8 * Math.abs(Math.sin(a * 4)) * frac : 0;
      ring.push(neToGltf(n, e, yBase + rib));
    }
    bioRings.push(ring);
  }
  sc.get(matRoof).addLoft(bioRings, true, false, true);

  // 4G. Planetarium Rio Tinto Alcan (OSM way/160672184 + twin cones 1284741135, 1284741136)
  const planBaseNE = getWayNE(160672184);
  sc.get(matConcrete).addExtrudedNE(lod === 2 || collisionOnly ? planBaseNE.filter((_, i) => i % 2 === 0) : planBaseNE, -2.0, 6.0);
  // Two iconic tilted metallic aluminum cones
  for (const [coneId, tiltN, tiltE] of [[1284741135, 3.5, 2.0], [1284741136, -2.5, -3.0]] as const) {
    const cPts = getWayNE(coneId);
    let cN = 0, cE = 0;
    for (const [n, e] of cPts) { cN += n; cE += e; }
    cN /= cPts.length; cE /= cPts.length;
    const segs = lod === 0 ? 16 : 8;
    const rBot: [number, number, number][] = [];
    const rTop: [number, number, number][] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      rBot.push(neToGltf(cN + Math.sin(a) * 12.5, cE + Math.cos(a) * 12.5, 5.5));
      rTop.push(neToGltf(cN + tiltN + Math.sin(a) * 7.2, cE + tiltE + Math.cos(a) * 7.2, 18.0));
    }
    sc.get(matAl).addLoft([rBot, rTop], true, false, true);
  }

  // 4H. Stade Saputo (OSM way/95436479 + west roof 1299817869 + main roof 1299817870)
  const saputoNE = getWayNE(95436479);
  sc.get(matConcrete).addExtrudedNE(saputoNE, -2.0, 7.5);
  if (!collisionOnly) {
    // Green soccer pitch inside Stade Saputo (center ~ N:589.6, E:-74.7, axis -9.4 deg)
    const sCN = 589.6, sCE = -74.7, sRot = (-9.4 * Math.PI) / 180;
    const pitchNE: [number, number][] = [
      [-55, -36], [55, -36], [55, 36], [-55, 36],
    ].map(([dn, de]) => [
      sCN + dn * Math.cos(sRot) - de * Math.sin(sRot),
      sCE + dn * Math.sin(sRot) + de * Math.cos(sRot),
    ]);
    sc.get(matTurf).addExtrudedNE(pitchNE, 7.4, 7.8);
  }
  // West & East/U cantilevered stadium roofs on exact OSM roof footprints (~20.5 m AGL, MNS verified!)
  const sapWestRoof = getWayNE(1299817869);
  sc.get(matSteel).addExtrudedNE(sapWestRoof, 17.5, 20.8);
  const sapMainRoof = getWayNE(1299817870);
  // Make stand base under roofs so collision & visuals look grounded
  sc.get(matDark).addExtrudedNE(sapWestRoof, 7.5, 17.5);
  sc.get(matSteel).addExtrudedNE(sapMainRoof, 17.0, 20.5);

  // 4I. Centre Pierre-Charbonneau (OSM way/46866400, MNS ~20 m AGL)
  const pCharbNE = getWayNE(46866400);
  sc.get(matConcrete).addExtrudedNE(pCharbNE, -2.0, 18.5);

  // 4J. Botanical Garden Edge (OSM way/87382664 east flank west of Sherbrooke St, E in [-440, -215])
  if (!collisionOnly) {
    const botEdgeNE: [number, number][] = [
      [-220, -450], [-220, -215], [680, -215], [680, -450],
    ];
    sc.get(matPark).addExtrudedNE(botEdgeNE, -1.5, 0.4);

    // Low-poly tree canopy clusters on LOD0 (deterministic pseudo-random grid)
    if (lod === 0) {
      const tb = sc.get(matTree);
      let seed = 1976;
      const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      for (let i = 0; i < 85; i++) {
        const n = -190 + rand() * 830;
        const e = -430 + rand() * 195;
        const rad = 7 + rand() * 7;
        const h = 9 + rand() * 7;
        // 5-sided low-poly dome/pyramid canopy (10 tris per tree -> 850 tris total!)
        const sides = 5;
        const baseRing: [number, number, number][] = [];
        const midRing: [number, number, number][] = [];
        for (let s = 0; s < sides; s++) {
          const a = (s / sides) * Math.PI * 2 + rand() * 0.2;
          baseRing.push(neToGltf(n + Math.sin(a) * rad * 0.7, e + Math.cos(a) * rad * 0.7, 2.5));
          midRing.push(neToGltf(n + Math.sin(a) * rad, e + Math.cos(a) * rad, h * 0.65));
        }
        tb.addLoft([baseRing, midRing], true, false, true);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 5. Export to glTF 2.0 Binary (.glb) via @gltf-transform/core
// ---------------------------------------------------------------------------
const MATERIAL_DEFS: Record<MatKey, { color: [number, number, number, number]; rough: number; metal: number }> = {
  concrete_warm: { color: [0.80, 0.78, 0.73, 1], rough: 0.85, metal: 0.0 },
  concrete_dark: { color: [0.46, 0.45, 0.43, 1], rough: 0.82, metal: 0.05 },
  steel_light:   { color: [0.89, 0.90, 0.92, 1], rough: 0.58, metal: 0.12 },
  roof_membrane: { color: [0.92, 0.91, 0.88, 1], rough: 0.72, metal: 0.0 },
  glass_dark:    { color: [0.18, 0.28, 0.38, 1], rough: 0.24, metal: 0.35 },
  metal_al:      { color: [0.78, 0.81, 0.84, 1], rough: 0.38, metal: 0.40 },
  turf_green:    { color: [0.22, 0.48, 0.21, 1], rough: 0.95, metal: 0.0 },
  park_ground:   { color: [0.30, 0.44, 0.25, 1], rough: 0.96, metal: 0.0 },
  tree_canopy:   { color: [0.19, 0.36, 0.18, 1], rough: 0.92, metal: 0.0 },
  asphalt_plaza: { color: [0.64, 0.63, 0.60, 1], rough: 0.90, metal: 0.0 },
  collision:     { color: [0.80, 0.20, 0.20, 1], rough: 1.00, metal: 0.0 },
};

function computeVertexNormals(pos: Float32Array, idx: Uint32Array): Float32Array {
  const nrm = new Float32Array(pos.length);
  for (let i = 0; i < idx.length; i += 3) {
    const ia = idx[i] * 3, ib = idx[i + 1] * 3, ic = idx[i + 2] * 3;
    const ax = pos[ia], ay = pos[ia + 1], az = pos[ia + 2];
    const ux = pos[ib] - ax, uy = pos[ib + 1] - ay, uz = pos[ib + 2] - az;
    const vx = pos[ic] - ax, vy = pos[ic + 1] - ay, vz = pos[ic + 2] - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    nrm[ia] += nx; nrm[ia + 1] += ny; nrm[ia + 2] += nz;
    nrm[ib] += nx; nrm[ib + 1] += ny; nrm[ib + 2] += nz;
    nrm[ic] += nx; nrm[ic + 1] += ny; nrm[ic + 2] += nz;
  }
  for (let i = 0; i < nrm.length; i += 3) {
    const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]);
    if (l > 1e-8) { nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l; }
    else { nrm[i + 1] = 1; }
  }
  return nrm;
}

function addCollectorToDoc(doc: Document, buf: ReturnType<Document["createBuffer"]>, matMap: Map<MatKey, GltfMaterial>, name: string, sc: SceneCollector) {
  const groupNode = doc.createNode(name);
  const mesh = doc.createMesh(name);
  for (const [matKey, bucket] of sc.buckets.entries()) {
    if (bucket.idx.length === 0) continue;
    const posArr = new Float32Array(bucket.pos);
    const idxArr = new Uint32Array(bucket.idx);
    const nrmArr = computeVertexNormals(posArr, idxArr);
    let mat = matMap.get(matKey);
    if (!mat) {
      const d = MATERIAL_DEFS[matKey];
      mat = doc.createMaterial(matKey)
        .setBaseColorFactor(d.color)
        .setRoughnessFactor(d.rough)
        .setMetallicFactor(d.metal);
      matMap.set(matKey, mat);
    }
    const prim = doc.createPrimitive()
      .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(posArr).setBuffer(buf))
      .setAttribute("NORMAL", doc.createAccessor().setType("VEC3").setArray(nrmArr).setBuffer(buf))
      .setIndices(doc.createAccessor().setType("SCALAR").setArray(idxArr).setBuffer(buf))
      .setMaterial(mat);
    mesh.addPrimitive(prim);
  }
  groupNode.setMesh(mesh);
  return groupNode;
}

async function main() {
  const outDir = "/workspace/fpv-sim/olympic-stadium/assets";
  fs.mkdirSync(outDir, { recursive: true });
  const io = new NodeIO();

  // 1. Render GLB with 3 LOD groups: LOD0_High, LOD1_Medium, LOD2_Low
  const renderDoc = new Document();
  renderDoc.getRoot().getAsset().generator = "Aether FPV Procedural Olympic Stadium Generator";
  renderDoc.getRoot().getAsset().copyright = "Procedural geometry (MIT/project-owned) placed on OpenStreetMap footprints (© OpenStreetMap contributors, ODbL) and verified against Ville de Montréal MNS 2015 (CC BY 4.0).";
  renderDoc.getRoot().setExtras({
    originLat: ORIGIN_LAT,
    originLon: ORIGIN_LON,
    originAltM: ORIGIN_ALT_M,
    axes: "+X East, +Y Up, -Z North (NED->glTF: x=E, y=-D, z=-N)",
    lodDistancesM: { LOD0_High: 0, LOD1_Medium: 1500, LOD2_Low: 4000 },
    replacedOsmWayIds: [108505523, 20213158, 26699302, 160672184, 1284741135, 1284741136, 1284741137, 95436479, 1299817869, 1299817870, 46866400],
  });
  const rBuf = renderDoc.createBuffer();
  const rMats = new Map<MatKey, GltfMaterial>();
  const rScene = renderDoc.createScene("OlympicPark");

  const lodStats: Record<string, number> = {};
  for (const [lod, name] of [[0, "LOD0_High"], [1, "LOD1_Medium"], [2, "LOD2_Low"]] as const) {
    const sc = new SceneCollector();
    buildOlympicStadium(sc, lod, false);
    buildMontrealTower(sc, lod, false);
    buildNeighbours(sc, lod, false);
    lodStats[name] = sc.totalTris();
    rScene.addChild(addCollectorToDoc(renderDoc, rBuf, rMats, name, sc));
  }

  const renderPath = path.join(outDir, "olympic-stadium.glb");
  await io.write(renderPath, renderDoc);
  const renderSize = fs.statSync(renderPath).size;

  // 2. Separate Low-Poly Watertight Collision GLB (for three-mesh-bvh)
  const colDoc = new Document();
  colDoc.getRoot().getAsset().generator = "Aether FPV Procedural Olympic Stadium Collision Generator";
  colDoc.getRoot().setExtras({
    originLat: ORIGIN_LAT,
    originLon: ORIGIN_LON,
    originAltM: ORIGIN_ALT_M,
    axes: "+X East, +Y Up, -Z North (NED->glTF: x=E, y=-D, z=-N)",
    purpose: "Static collision mesh for three-mesh-bvh",
  });
  const cBuf = colDoc.createBuffer();
  const cMats = new Map<MatKey, GltfMaterial>();
  const cScene = colDoc.createScene("OlympicPark_Collision");
  const cSc = new SceneCollector();
  buildOlympicStadium(cSc, 2, true);
  buildMontrealTower(cSc, 2, true);
  buildNeighbours(cSc, 2, true);
  cScene.addChild(addCollectorToDoc(colDoc, cBuf, cMats, "OlympicPark_Collider", cSc));

  const colPath = path.join(outDir, "olympic-stadium-collision.glb");
  await io.write(colPath, colDoc);
  const colSize = fs.statSync(colPath).size;

  console.log("=== PROCEDURAL GENERATION COMPLETE ===");
  console.log("Render GLB:", renderPath, `(${(renderSize / 1024).toFixed(1)} KB)`);
  for (const [k, v] of Object.entries(lodStats)) {
    console.log(`  ${k.padEnd(14)}: ${v.toLocaleString()} tris`);
  }
  console.log("Collision GLB:", colPath, `(${(colSize / 1024).toFixed(1)} KB, ${cSc.totalTris().toLocaleString()} tris)`);
}

await main();
