import * as THREE from "three";
import type { AircraftDefinition } from "../data/aircraftCatalog";

export interface DuctGeometrySpec {
  segmentsByLod: [number, number, number];
  tipClearanceM: number;
  innerRadiusM: number;
  wallThicknessM: number;
  outerRadiusM: number;
  outerSupportLengthM: number;
  outerSupportWidthM: number;
  adjacentGapM: number;
  mergedShroud: boolean;
}

interface Point2 {
  x: number;
  z: number;
}

const WELD_M = 1e-5;

export function ductGeometryOf(aircraft: AircraftDefinition): DuctGeometrySpec | null {
  if (!aircraft.visual.ducts) return null;
  if (aircraft.visual.ductGeometry) return aircraft.visual.ductGeometry;
  return defaultDuctGeometry(aircraft);
}

/** Spec fallback when a ducted catalog entry has no ductGeometry. */
export function defaultDuctGeometry(aircraft: AircraftDefinition): DuctGeometrySpec {
  const diameter = aircraft.physics.geometry.propDiameterM;
  const clearance = Math.max(0.001, 0.015 * diameter);
  const innerRadiusM = diameter / 2 + clearance;
  const motors = aircraft.visual.propellers;
  let spacing = Number.POSITIVE_INFINITY;
  for (let i = 0; i < motors.length; i++) {
    for (let j = i + 1; j < motors.length; j++) {
      const dx = motors[i]!.positionM[0] - motors[j]!.positionM[0];
      const dz = motors[i]!.positionM[2] - motors[j]!.positionM[2];
      if (Math.abs(dx) < 1e-6 || Math.abs(dz) < 1e-6) spacing = Math.min(spacing, Math.hypot(dx, dz));
    }
  }
  const envelope = aircraft.visual.envelopeM;
  const fillWall = (Math.min(envelope.length, envelope.width) - spacing) / 2 - innerRadiusM;
  const wallThicknessM = Math.max(0.0008, fillWall);
  const outerRadiusM = innerRadiusM + wallThicknessM;
  const adjacentGapM = spacing - 2 * outerRadiusM;
  return {
    segmentsByLod: [20, 12, 8],
    tipClearanceM: clearance,
    innerRadiusM,
    wallThicknessM,
    outerRadiusM,
    outerSupportLengthM: Math.max(outerRadiusM, (envelope.length - spacing) / 2),
    outerSupportWidthM: Math.max(outerRadiusM, (envelope.width - spacing) / 2),
    adjacentGapM,
    mergedShroud: adjacentGapM <= 0,
  };
}

export function ductSegmentsForLod(aircraft: AircraftDefinition, level: 0 | 1 | 2): number {
  return ductGeometryOf(aircraft)?.segmentsByLod[level] ?? (level === 0 ? 20 : level === 1 ? 12 : 8);
}

export function needsMergedShroud(aircraft: AircraftDefinition): boolean {
  const geometry = ductGeometryOf(aircraft);
  if (!geometry) return false;
  return geometry.mergedShroud || geometry.adjacentGapM <= 0;
}

/** Closed extruded ducts, or one shared shroud, for one LOD. */
export function createDuctMeshes(
  aircraft: AircraftDefinition,
  level: 0 | 1 | 2,
  yMin: number,
  yMax: number,
): Array<{ name: string; geometry: THREE.BufferGeometry }> {
  const geometry = ductGeometryOf(aircraft);
  if (!geometry) throw new Error(`${aircraft.id} has no duct geometry`);
  const segments = geometry.segmentsByLod[level];
  const motors = aircraft.visual.propellers.map((prop) => ({
    x: prop.positionM[0],
    z: prop.positionM[2],
    node: prop.node,
  }));
  const holes = motors.map((motor) => regularPolygon(motor, geometry.innerRadiusM, segments));
  const outers = motors.map((motor) => outerPolygon(motor, geometry, segments));
  if (needsMergedShroud(aircraft)) {
    return [{ name: "duct-shroud", geometry: extrudeWithHoles(unionPolygons(outers), holes, yMin, yMax) }];
  }
  return outers.map((outer, index) => ({
    name: `${motors[index]!.node}-duct`,
    geometry: extrudeWithHoles(outer, [holes[index]!], yMin, yMax),
  }));
}

export function outerPolygon(
  motor: Point2,
  geometry: DuctGeometrySpec,
  segments: number,
): Point2[] {
  const points: Point2[] = [];
  for (let k = 0; k < segments; k++) {
    const faceA = faceLine(motor, geometry, segments, k);
    const faceB = faceLine(motor, geometry, segments, (k + 1) % segments);
    points.push(intersectFaces(faceA, faceB));
  }
  return points;
}

export function regularPolygon(center: Point2, apothem: number, segments: number): Point2[] {
  const vertexRadius = apothem / Math.cos(Math.PI / segments);
  const points: Point2[] = [];
  for (let k = 0; k < segments; k++) {
    const angle = ((k + 0.5) * 2 * Math.PI) / segments;
    points.push({
      x: center.x + Math.cos(angle) * vertexRadius,
      z: center.z + Math.sin(angle) * vertexRadius,
    });
  }
  return points;
}

function faceLine(
  motor: Point2,
  geometry: DuctGeometrySpec,
  segments: number,
  face: number,
): { nx: number; nz: number; d: number } {
  const theta = (face * 2 * Math.PI) / segments;
  const nx = Math.cos(theta);
  const nz = Math.sin(theta);
  const outwardX = Math.sign(motor.x);
  const outwardZ = Math.sign(motor.z);
  const alignWidth = Math.max(0, nx * outwardX);
  const alignLength = Math.max(0, nz * outwardZ);
  const apothem =
    geometry.outerRadiusM +
    (geometry.outerSupportWidthM - geometry.outerRadiusM) * alignWidth +
    (geometry.outerSupportLengthM - geometry.outerRadiusM) * alignLength;
  return { nx, nz, d: apothem + nx * motor.x + nz * motor.z };
}

function intersectFaces(
  a: { nx: number; nz: number; d: number },
  b: { nx: number; nz: number; d: number },
): Point2 {
  const det = a.nx * b.nz - a.nz * b.nx;
  return {
    x: (a.d * b.nz - b.d * a.nz) / det,
    z: (a.nx * b.d - b.nx * a.d) / det,
  };
}

function unionPolygons(polygons: Point2[][]): Point2[] {
  const pieces: Array<{ a: Point2; b: Point2 }> = [];
  for (let i = 0; i < polygons.length; i++) {
    const poly = polygons[i]!;
    for (let e = 0; e < poly.length; e++) {
      const a = poly[e]!;
      const b = poly[(e + 1) % poly.length]!;
      const cuts = [0, 1];
      for (let j = 0; j < polygons.length; j++) {
        if (j === i) continue;
        const other = polygons[j]!;
        for (let f = 0; f < other.length; f++) {
          const hit = segmentIntersection(a, b, other[f]!, other[(f + 1) % other.length]!);
          if (hit) cuts.push(hit.t);
        }
      }
      cuts.sort((left, right) => left - right);
      for (let c = 0; c < cuts.length - 1; c++) {
        const t0 = cuts[c]!;
        const t1 = cuts[c + 1]!;
        if (t1 - t0 < 1e-8) continue;
        const mid = lerp(a, b, (t0 + t1) / 2);
        const insideOther = polygons.some((candidate, index) => index !== i && pointInPolygon(mid, candidate));
        if (!insideOther) pieces.push(orientBoundaryPiece(lerp(a, b, t0), lerp(a, b, t1), polygons));
      }
    }
  }
  return chainLoop(pieces);
}

function orientBoundaryPiece(a: Point2, b: Point2, polygons: Point2[][]): { a: Point2; b: Point2 } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = Math.hypot(dx, dz) || 1;
  const left = { x: (a.x + b.x) / 2 - (dz / length) * 1e-5, z: (a.z + b.z) / 2 + (dx / length) * 1e-5 };
  const insideLeft = polygons.some((polygon) => pointInPolygon(left, polygon));
  return insideLeft ? { a, b } : { a: b, b: a };
}

function chainLoop(pieces: Array<{ a: Point2; b: Point2 }>): Point2[] {
  if (pieces.length === 0) throw new Error("duct union produced no boundary");
  const unused = pieces.map((piece) => ({ a: piece.a, b: piece.b }));
  const loop = [unused[0]!.a, unused[0]!.b];
  unused.splice(0, 1);
  while (unused.length > 0) {
    const tip = loop[loop.length - 1]!;
    const index = unused.findIndex((piece) => samePoint(piece.a, tip) || samePoint(piece.b, tip));
    if (index < 0) break;
    const piece = unused.splice(index, 1)[0]!;
    loop.push(samePoint(piece.a, tip) ? piece.b : piece.a);
  }
  if (loop.length > 1 && samePoint(loop[0]!, loop[loop.length - 1]!)) loop.pop();
  return loop;
}

function extrudeWithHoles(outerInput: Point2[], holeInputs: Point2[][], yMin: number, yMax: number): THREE.BufferGeometry {
  const outer = orientLoop(dedupeLoop(outerInput), true);
  const holes = holeInputs.map((hole) => orientLoop(dedupeLoop(hole), false));
  const contour = outer.map((point) => new THREE.Vector2(point.x, point.z));
  const holePaths = holes.map((hole) => hole.map((point) => new THREE.Vector2(point.x, point.z)));
  const faces = THREE.ShapeUtils.triangulateShape(contour, holePaths);
  const ring = [...outer, ...holes.flat()];
  const positions: number[] = [];
  const indices: number[] = [];
  const pushVertex = (point: Point2, y: number) => {
    positions.push(point.x, y, point.z);
    return positions.length / 3 - 1;
  };
  const bottom = ring.map((point) => pushVertex(point, yMin));
  const top = ring.map((point) => pushVertex(point, yMax));
  for (const face of faces) {
    const a = contourOrHole(outer, holes, face[0]!);
    const b = contourOrHole(outer, holes, face[1]!);
    const c = contourOrHole(outer, holes, face[2]!);
    const area = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
    if (area <= 1e-12) {
      const repair = repairPoint(a, b, c, outer, holes);
      const bottomRepair = pushVertex(repair, yMin);
      const topRepair = pushVertex(repair, yMax);
      pushOriented(indices, positions, bottom[face[0]!]!, bottom[face[1]!]!, bottomRepair, -1);
      pushOriented(indices, positions, bottom[face[1]!]!, bottom[face[2]!]!, bottomRepair, -1);
      pushOriented(indices, positions, bottom[face[2]!]!, bottom[face[0]!]!, bottomRepair, -1);
      pushOriented(indices, positions, top[face[0]!]!, top[face[1]!]!, topRepair, 1);
      pushOriented(indices, positions, top[face[1]!]!, top[face[2]!]!, topRepair, 1);
      pushOriented(indices, positions, top[face[2]!]!, top[face[0]!]!, topRepair, 1);
      continue;
    }
    // (x, z) CCW gives a -Y normal, so reverse the top and keep the bottom facing down.
    indices.push(bottom[face[0]!]!, bottom[face[1]!]!, bottom[face[2]!]!);
    indices.push(top[face[0]!]!, top[face[2]!]!, top[face[1]!]!);
  }
  const addWall = (loop: Point2[], offset: number, outward: boolean) => {
    for (let i = 0; i < loop.length; i++) {
      const next = (i + 1) % loop.length;
      const b0 = bottom[offset + i]!;
      const b1 = bottom[offset + next]!;
      const t0 = top[offset + i]!;
      const t1 = top[offset + next]!;
      if (outward) indices.push(b0, t1, b1, b0, t0, t1);
      else indices.push(b0, b1, t1, b0, t1, t0);
    }
  };
  addWall(outer, 0, true);
  let offset = outer.length;
  for (const hole of holes) {
    // Holes are already clockwise, so the outer-wall winding points the inner face at the prop axis.
    addWall(hole, offset, true);
    offset += hole.length;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function pushOriented(indices: number[], positions: number[], i0: number, i1: number, i2: number, ySign: number): void {
  const ax = positions[i0 * 3]!;
  const az = positions[i0 * 3 + 2]!;
  const bx = positions[i1 * 3]! - ax;
  const bz = positions[i1 * 3 + 2]! - az;
  const cx = positions[i2 * 3]! - ax;
  const cz = positions[i2 * 3 + 2]! - az;
  const ny = bz * cx - bx * cz;
  if (ny * ySign >= 0) indices.push(i0, i1, i2);
  else indices.push(i0, i2, i1);
}

function repairPoint(a: Point2, b: Point2, c: Point2, outer: Point2[], holes: Point2[][]): Point2 {
  const mid = { x: (a.x + b.x + c.x) / 3, z: (a.z + b.z + c.z) / 3 };
  const dx = c.x - a.x;
  const dz = c.z - a.z;
  const length = Math.hypot(dx, dz) || 1;
  for (const sign of [1, -1]) {
    const candidate = { x: mid.x + (-dz / length) * sign * 4e-4, z: mid.z + (dx / length) * sign * 4e-4 };
    const inHole = holes.some((hole) => pointInPolygon(candidate, hole));
    if (!inHole && pointInPolygon(candidate, outer)) return candidate;
  }
  return { x: mid.x, z: mid.z + 4e-4 };
}

function contourOrHole(outer: Point2[], holes: Point2[][], index: number): Point2 {
  if (index < outer.length) return outer[index]!;
  let cursor = index - outer.length;
  for (const hole of holes) {
    if (cursor < hole.length) return hole[cursor]!;
    cursor -= hole.length;
  }
  return outer[0]!;
}

function dedupeLoop(loop: Point2[]): Point2[] {
  const cleaned: Point2[] = [];
  for (const point of loop) {
    const prev = cleaned[cleaned.length - 1];
    if (prev && samePoint(prev, point)) continue;
    cleaned.push(point);
  }
  if (cleaned.length > 1 && samePoint(cleaned[0]!, cleaned[cleaned.length - 1]!)) cleaned.pop();
  const reduced: Point2[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const prev = cleaned[(i + cleaned.length - 1) % cleaned.length]!;
    const point = cleaned[i]!;
    const next = cleaned[(i + 1) % cleaned.length]!;
    const cross = (point.x - prev.x) * (next.z - point.z) - (point.z - prev.z) * (next.x - point.x);
    if (Math.abs(cross) <= 1e-12) continue;
    reduced.push(point);
  }
  return reduced.length >= 3 ? reduced : cleaned;
}

function orientLoop(loop: Point2[], counterClockwise: boolean): Point2[] {
  let area = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!;
    const b = loop[(i + 1) % loop.length]!;
    area += a.x * b.z - b.x * a.z;
  }
  const isCcw = area > 0;
  return isCcw === counterClockwise ? loop : [...loop].reverse();
}

function segmentIntersection(a: Point2, b: Point2, c: Point2, d: Point2): { t: number } | null {
  const r = { x: b.x - a.x, z: b.z - a.z };
  const s = { x: d.x - c.x, z: d.z - c.z };
  const denom = r.x * s.z - r.z * s.x;
  if (Math.abs(denom) < 1e-12) return null;
  const q = { x: c.x - a.x, z: c.z - a.z };
  const t = (q.x * s.z - q.z * s.x) / denom;
  const u = (q.x * r.z - q.z * r.x) / denom;
  if (t <= 1e-8 || t >= 1 - 1e-8 || u <= 1e-8 || u >= 1 - 1e-8) return null;
  return { t };
}

function pointInPolygon(point: Point2, polygon: Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    const crosses = a.z > point.z !== b.z > point.z && point.x < ((b.x - a.x) * (point.z - a.z)) / (b.z - a.z) + a.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function lerp(a: Point2, b: Point2, t: number): Point2 {
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
}

function samePoint(a: Point2, b: Point2): boolean {
  return Math.hypot(a.x - b.x, a.z - b.z) <= WELD_M;
}

/** Distance from the origin along a ray to the outer shroud, or null if the ray misses. */
export function rayOuterDistance(geometry: THREE.BufferGeometry, dirX: number, dirZ: number): number | null {
  const position = geometry.getAttribute("position");
  const index = geometry.getIndex();
  if (!index) return null;
  let best: number | null = null;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < index.count; i += 3) {
    a.fromBufferAttribute(position, index.getX(i));
    b.fromBufferAttribute(position, index.getX(i + 1));
    c.fromBufferAttribute(position, index.getX(i + 2));
    const hit = rayTriangleXZ(dirX, dirZ, a, b, c);
    if (hit !== null && hit > 1e-6 && (best === null || hit > best)) best = hit;
  }
  return best;
}

function rayTriangleXZ(dirX: number, dirZ: number, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): number | null {
  const edges: Array<[THREE.Vector3, THREE.Vector3]> = [
    [a, b],
    [b, c],
    [c, a],
  ];
  let best: number | null = null;
  for (const [p, q] of edges) {
    const ex = q.x - p.x;
    const ez = q.z - p.z;
    const denom = dirX * ez - dirZ * ex;
    if (Math.abs(denom) < 1e-12) continue;
    const t = (p.x * ez - p.z * ex) / denom;
    const u = (p.x * dirZ - p.z * dirX) / denom;
    if (t > 1e-6 && u >= -1e-6 && u <= 1 + 1e-6 && (best === null || t < best)) best = t;
  }
  return best;
}
