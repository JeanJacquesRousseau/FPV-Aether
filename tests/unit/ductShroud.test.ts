import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { createProceduralAircraft } from "../../src/render/aircraftVisual";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("duct shrouds", () => {
  it("fits every ducted LOD0 bounding box inside the catalog envelope", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const ducted = catalog.aircraft.filter((aircraft) => aircraft.visual.ducts);
    expect(ducted).toHaveLength(8);
    for (const aircraft of ducted) {
      const model = createProceduralAircraft(aircraft);
      const lod = model.getObjectByName("lod-0");
      if (!lod) throw new Error(`${aircraft.id} missing lod-0`);
      const box = lodBoundingBox(lod);
      const envelope = aircraft.visual.envelopeM;
      expect(box.width, `${aircraft.id} LOD0 width`).toBeLessThanOrEqual(envelope.width + 5e-5);
      expect(box.length, `${aircraft.id} LOD0 length`).toBeLessThanOrEqual(envelope.length + 5e-5);
      expect(box.height, `${aircraft.id} LOD0 height`).toBeLessThanOrEqual(envelope.height + 5e-5);
      expect(box.height, `${aircraft.id} LOD0 height`).toBeGreaterThanOrEqual(envelope.height * 0.97);
    }
  });

  it("builds a watertight shroud with no intersecting duct meshes", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    for (const aircraft of catalog.aircraft.filter((item) => item.visual.ducts)) {
      const geometry = aircraft.visual.ductGeometry;
      if (!geometry) throw new Error(`${aircraft.id} missing ductGeometry`);
      const model = createProceduralAircraft(aircraft);
      for (const level of [0, 1, 2] as const) {
        const lod = model.getObjectByName(`lod-${level}`);
        if (!lod) throw new Error(`${aircraft.id} missing lod-${level}`);
        const ducts = ductMeshes(lod);
        if (geometry.adjacentGapM <= 0 || geometry.mergedShroud) {
          expect(ducts, `${aircraft.id} lod-${level} merged shroud`).toHaveLength(1);
        } else {
          expect(ducts).toHaveLength(4);
        }
        expect(ductMeshesIntersect(ducts), `${aircraft.id} lod-${level} duct intersection`).toBe(false);
        for (const shroud of ducts) {
          expect(manifoldReport(shroud).openEdges, `${aircraft.id} lod-${level} open edges`).toBe(0);
          expect(manifoldReport(shroud).duplicateFaces, `${aircraft.id} lod-${level} duplicate faces`).toBe(0);
          expect(minimumWallM(shroud, aircraft), `${aircraft.id} lod-${level} wall`).toBeGreaterThanOrEqual(0.0008 - 1e-6);
        }
        for (const prop of aircraft.visual.propellers) {
          const arm = lod.getObjectByName(`arm-${prop.node}`);
          if (!(arm instanceof THREE.Mesh)) throw new Error(`${aircraft.id} missing arm on lod-${level}`);
          const gap = Math.min(...ducts.map((duct) => armOuterGap(arm, duct, prop.positionM)));
          expect(gap, `${aircraft.id} lod-${level} ${prop.node} arm`).toBeLessThanOrEqual(0.0001);
        }
      }
    }
  });

  it("points duct top, bottom, and outer faces outward", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    for (const aircraft of catalog.aircraft.filter((item) => item.visual.ducts)) {
      const model = createProceduralAircraft(aircraft);
      for (const level of [0, 1, 2] as const) {
        const lod = model.getObjectByName(`lod-${level}`)!;
        for (const duct of ductMeshes(lod)) {
          const report = outwardNormals(duct, aircraft);
          expect(report.topInward, `${aircraft.id} lod-${level} top`).toBe(0);
          expect(report.bottomInward, `${aircraft.id} lod-${level} bottom`).toBe(0);
          expect(report.outerInward, `${aircraft.id} lod-${level} outer`).toBe(0);
          expect(report.innerOutward, `${aircraft.id} lod-${level} inner`).toBe(0);
        }
      }
    }
  });

  it("keeps every ducted arm at least 2 mm below the blades and blur disc", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    for (const aircraft of catalog.aircraft.filter((item) => item.visual.ducts)) {
      const model = createProceduralAircraft(aircraft);
      for (const level of [0, 1, 2] as const) {
        const lod = model.getObjectByName(`lod-${level}`)!;
        lod.updateMatrixWorld(true);
        const ducts = ductMeshes(lod);
        const ductBottom = Math.min(...ducts.map((duct) => new THREE.Box3().setFromObject(duct).min.y));
        for (const prop of aircraft.visual.propellers) {
          const pivot = lod.getObjectByName(prop.node)!;
          const bladeMin = meshMinY(pivot, "-blade-");
          const blurMin = meshMinY(pivot, "-blur");
          const arm = lod.getObjectByName(`arm-${prop.node}`);
          if (!(arm instanceof THREE.Mesh)) throw new Error(`${aircraft.id} missing arm on lod-${level}`);
          const armBox = new THREE.Box3().setFromObject(arm);
          expect(bladeMin - armBox.max.y, `${aircraft.id} lod-${level} ${prop.node} blade clearance`).toBeGreaterThanOrEqual(0.002 - 1e-6);
          expect(blurMin - armBox.max.y, `${aircraft.id} lod-${level} ${prop.node} blur clearance`).toBeGreaterThanOrEqual(0.002 - 1e-6);
          expect(armBox.min.y, `${aircraft.id} lod-${level} ${prop.node} arm attachment`).toBeGreaterThanOrEqual(ductBottom - 1e-6);
        }
      }
    }
  });

  it("keeps arms, LEDs, and cameras out of the propeller sweep", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    for (const aircraft of catalog.aircraft.filter((item) => item.visual.ducts)) {
      const model = createProceduralAircraft(aircraft);
      for (const level of [0, 1, 2] as const) {
        const lod = model.getObjectByName(`lod-${level}`)!;
        expect(sweepIntrusions(lod, aircraft), `${aircraft.id} lod-${level}`).toEqual([]);
      }
    }
  });

  it("falls back to default ducts when ductGeometry is missing", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const aircraft = catalog.aircraft.find((item) => item.id === "dji-avata-2")!;
    const fallback = {
      ...aircraft,
      visual: { ...aircraft.visual, ductGeometry: undefined },
    };
    const model = createProceduralAircraft(fallback);
    const lod = model.getObjectByName("lod-0")!;
    expect(ductMeshes(lod).length).toBeGreaterThan(0);

    const whoop = catalog.aircraft.find((item) => item.id === "generic-3-cinewhoop")!;
    const mergedFallback = createProceduralAircraft({
      ...whoop,
      visual: { ...whoop.visual, ductGeometry: undefined },
    });
    expect(ductMeshes(mergedFallback.getObjectByName("lod-0")!)).toHaveLength(1);
  });

  it("keeps every ducted part connected to the airframe", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    for (const aircraft of catalog.aircraft.filter((item) => item.visual.ducts)) {
      const model = createProceduralAircraft(aircraft);
      for (const level of [0, 1, 2] as const) {
        const lod = model.getObjectByName(`lod-${level}`)!;
        expect(detachedParts(lod), `${aircraft.id} lod-${level}`).toEqual([]);
        const body = new THREE.Box3().setFromObject(lod.getObjectByName("airframe-body")!);
        for (const name of ["height-canopy", "landing-gear"]) {
          const part = lod.getObjectByName(name);
          if (!(part instanceof THREE.Mesh)) throw new Error(`${aircraft.id} missing ${name}`);
          expect(body.intersectsBox(new THREE.Box3().setFromObject(part)), `${aircraft.id} lod-${level} ${name}`).toBe(true);
        }
      }
    }
  });

  it("builds no degenerate shroud triangles", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const aircraft = catalog.aircraft.find((item) => item.id === "generic-3-cinewhoop")!;
    const model = createProceduralAircraft(aircraft);
    for (const level of [0, 1, 2] as const) {
      const lod = model.getObjectByName(`lod-${level}`)!;
      for (const duct of ductMeshes(lod)) {
        expect(degenerateTriangles(duct), `${aircraft.id} lod-${level}`).toBe(0);
      }
    }
  });

  it("keeps every ducted shroud clear, watertight, and inside the envelope", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const ducted = catalog.aircraft.filter((aircraft) => aircraft.visual.ducts);
    expect(ducted).toHaveLength(8);

    for (const aircraft of ducted) {
      const geometry = aircraft.visual.ductGeometry;
      if (!geometry) throw new Error(`${aircraft.id} missing ductGeometry`);
      const model = createProceduralAircraft(aircraft);
      for (const level of [0, 1, 2] as const) {
        const lod = model.getObjectByName(`lod-${level}`);
        if (!lod) throw new Error(`${aircraft.id} missing lod-${level}`);
        const ducts = ductMeshes(lod);
        expect(ducts.length, `${aircraft.id} lod-${level} duct meshes`).toBe(geometry.mergedShroud ? 1 : 4);
        expect(ductMeshesIntersect(ducts), `${aircraft.id} lod-${level} duct intersection`).toBe(false);
        for (const shroud of ducts) {
          expect(manifoldReport(shroud).openEdges, `${aircraft.id} lod-${level} open edges`).toBe(0);
          expect(manifoldReport(shroud).duplicateFaces, `${aircraft.id} lod-${level} duplicate faces`).toBe(0);
          expect(minimumWallM(shroud, aircraft), `${aircraft.id} lod-${level} wall`).toBeGreaterThanOrEqual(0.0008 - 1e-6);
        }

        const footprint = modelFootprint(lod, aircraft);
        expect(footprint.width).toBeLessThanOrEqual(aircraft.visual.envelopeM.width * 1.01);
        expect(footprint.length).toBeLessThanOrEqual(aircraft.visual.envelopeM.length * 1.01);
        if (level === 0) {
          const box = lodBoundingBox(lod);
          expect(box.width, `${aircraft.id} LOD0 width`).toBeLessThanOrEqual(aircraft.visual.envelopeM.width + 5e-5);
          expect(box.length, `${aircraft.id} LOD0 length`).toBeLessThanOrEqual(aircraft.visual.envelopeM.length + 5e-5);
          expect(box.height, `${aircraft.id} LOD0 height`).toBeLessThanOrEqual(aircraft.visual.envelopeM.height + 5e-5);
        }

        for (const prop of aircraft.visual.propellers) {
          const pivot = lod.getObjectByName(prop.node);
          if (!pivot) throw new Error(`${aircraft.id} missing ${prop.node}`);
          const tip = bladeTipRadius(pivot);
          const blur = blurRadius(pivot);
          expect(tip).toBeLessThanOrEqual(prop.diameterM / 2 + 1e-6);
          expect(blur).toBeLessThanOrEqual(prop.diameterM / 2 + 1e-6);
          const clearance = Math.min(...ducts.map((duct) => inscribedClearance(duct, pivot)));
          expect(clearance).toBeGreaterThanOrEqual(prop.diameterM / 2 + geometry.tipClearanceM - 1e-6);

          const arm = lod.getObjectByName(`arm-${prop.node}`);
          if (!(arm instanceof THREE.Mesh)) throw new Error(`${aircraft.id} missing arm on lod-${level}`);
          const gap = Math.min(...ducts.map((duct) => armOuterGap(arm, duct, prop.positionM)));
          expect(gap, `${aircraft.id} lod-${level} ${prop.node} arm`).toBeLessThanOrEqual(0.0001);
        }

        if (!geometry.mergedShroud && geometry.adjacentGapM > 0) {
          expect(separateDuctsDisjoint(aircraft, geometry.outerRadiusM)).toBe(true);
        }
      }
    }
  });
});

function outwardNormals(
  mesh: THREE.Mesh,
  aircraft: ReturnType<typeof parseAircraftCatalog>["aircraft"][number],
): { topInward: number; bottomInward: number; outerInward: number; innerOutward: number } {
  mesh.updateMatrixWorld(true);
  const position = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.getIndex()!;
  let topInward = 0;
  let bottomInward = 0;
  let outerInward = 0;
  let innerOutward = 0;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  mesh.geometry.computeBoundingBox();
  const yMin = mesh.geometry.boundingBox!.min.y;
  const yMax = mesh.geometry.boundingBox!.max.y;
  for (let i = 0; i < index.count; i += 3) {
    a.fromBufferAttribute(position, index.getX(i));
    b.fromBufferAttribute(position, index.getX(i + 1));
    c.fromBufferAttribute(position, index.getX(i + 2));
    const normal = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
    const center = a.clone().add(b).add(c).multiplyScalar(1 / 3);
    if (Math.abs(a.y - yMax) < 1e-6 && Math.abs(b.y - yMax) < 1e-6 && Math.abs(c.y - yMax) < 1e-6) {
      if (normal.y <= 0) topInward += 1;
    } else if (Math.abs(a.y - yMin) < 1e-6 && Math.abs(b.y - yMin) < 1e-6 && Math.abs(c.y - yMin) < 1e-6) {
      if (normal.y >= 0) bottomInward += 1;
    } else if (Math.abs(normal.y) < 0.5) {
      const nearest = nearestMotor(aircraft, center.x, center.z);
      const radial = new THREE.Vector3(center.x - nearest.x, 0, center.z - nearest.z);
      const inner = aircraft.visual.ductGeometry?.innerRadiusM ?? aircraft.physics.geometry.propDiameterM / 2;
      const outer = aircraft.visual.ductGeometry?.outerRadiusM ?? inner + 0.001;
      const split = (inner + outer) / 2;
      if (radial.length() > split && normal.dot(radial) <= 0) outerInward += 1;
      if (radial.length() <= split && normal.dot(radial) >= 0) innerOutward += 1;
    }
  }
  return { topInward, bottomInward, outerInward, innerOutward };
}

function detachedParts(lod: THREE.Object3D): string[] {
  lod.updateMatrixWorld(true);
  const items: Array<{ name: string; box: THREE.Box3 }> = [];
  lod.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.name.includes("-blade-") || obj.name.endsWith("-blur")) return;
    items.push({ name: obj.name || obj.uuid, box: new THREE.Box3().setFromObject(obj) });
  });
  const parent = items.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index]!)));
  const gap = (a: THREE.Box3, b: THREE.Box3) => {
    const dx = Math.max(0, a.min.x - b.max.x, b.min.x - a.max.x);
    const dy = Math.max(0, a.min.y - b.max.y, b.min.y - a.max.y);
    const dz = Math.max(0, a.min.z - b.max.z, b.min.z - a.max.z);
    return Math.hypot(dx, dy, dz);
  };
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (gap(items[i]!.box, items[j]!.box) <= 0.0005) parent[find(i)] = find(j);
    }
  }
  const body = items.findIndex((item) => item.name === "airframe-body");
  if (body < 0) return ["airframe-body"];
  const root = find(body);
  return items.filter((_, index) => find(index) !== root).map((item) => item.name);
}

function nearestMotor(
  aircraft: ReturnType<typeof parseAircraftCatalog>["aircraft"][number],
  x: number,
  z: number,
): { x: number; z: number } {
  let best = aircraft.visual.propellers[0]!;
  let bestD = Number.POSITIVE_INFINITY;
  for (const prop of aircraft.visual.propellers) {
    const d = Math.hypot(x - prop.positionM[0], z - prop.positionM[2]);
    if (d < bestD) {
      best = prop;
      bestD = d;
    }
  }
  return { x: best.positionM[0], z: best.positionM[2] };
}

function sweepIntrusions(lod: THREE.Object3D, aircraft: ReturnType<typeof parseAircraftCatalog>["aircraft"][number]): string[] {
  lod.updateMatrixWorld(true);
  const hits: string[] = [];
  const names = [
    ...aircraft.visual.propellers.map((prop) => `arm-${prop.node}`),
    ...aircraft.visual.leds.map((led) => led.node),
    aircraft.camera.node,
    "airframe-body",
  ];
  let sweepMin = Number.POSITIVE_INFINITY;
  let sweepMax = Number.NEGATIVE_INFINITY;
  for (const prop of aircraft.visual.propellers) {
    const pivot = lod.getObjectByName(prop.node);
    pivot?.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (!obj.name.includes("-blade-") && !obj.name.endsWith("-blur")) return;
      const position = obj.geometry.getAttribute("position");
      const vertex = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        vertex.fromBufferAttribute(position, i).applyMatrix4(obj.matrixWorld);
        sweepMin = Math.min(sweepMin, vertex.y);
        sweepMax = Math.max(sweepMax, vertex.y);
      }
    });
  }
  for (const name of names) {
    const obj = lod.getObjectByName(name);
    if (!(obj instanceof THREE.Mesh)) continue;
    const box = new THREE.Box3().setFromObject(obj);
    if (box.max.y < sweepMin - 1e-6 || box.min.y > sweepMax + 1e-6) continue;
    for (const prop of aircraft.visual.propellers) {
      const nearestX = Math.max(box.min.x, Math.min(prop.positionM[0], box.max.x));
      const nearestZ = Math.max(box.min.z, Math.min(prop.positionM[2], box.max.z));
      if (Math.hypot(nearestX - prop.positionM[0], nearestZ - prop.positionM[2]) < prop.diameterM / 2 - 1e-5) {
        hits.push(name);
        break;
      }
    }
  }
  return hits;
}

function degenerateTriangles(mesh: THREE.Mesh): number {
  const position = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.getIndex()!;
  let count = 0;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < index.count; i += 3) {
    a.fromBufferAttribute(position, index.getX(i));
    b.fromBufferAttribute(position, index.getX(i + 1));
    c.fromBufferAttribute(position, index.getX(i + 2));
    const area = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).length() / 2;
    if (area < 1e-12) count += 1;
  }
  return count;
}

function ductMeshes(lod: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  lod.traverse((obj) => {
    if (obj instanceof THREE.Mesh && (obj.name === "duct-shroud" || obj.name.endsWith("-duct"))) meshes.push(obj);
  });
  return meshes;
}

function lodBoundingBox(lod: THREE.Object3D): { width: number; length: number; height: number } {
  lod.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(lod);
  return { width: box.max.x - box.min.x, length: box.max.z - box.min.z, height: box.max.y - box.min.y };
}

function ductMeshesIntersect(meshes: THREE.Mesh[]): boolean {
  if (meshes.length < 2) return false;
  const boxes = meshes.map((mesh) => {
    mesh.updateMatrixWorld(true);
    return new THREE.Box3().setFromObject(mesh);
  });
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (boxes[i]!.intersectsBox(boxes[j]!)) return true;
    }
  }
  return false;
}

function manifoldReport(mesh: THREE.Mesh): { openEdges: number; duplicateFaces: number } {
  mesh.updateMatrixWorld(true);
  const position = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.getIndex();
  if (!index) return { openEdges: 1, duplicateFaces: 1 };
  const keyOf = (i: number) => {
    const v = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
    return `${v.x.toFixed(5)},${v.y.toFixed(5)},${v.z.toFixed(5)}`;
  };
  const edges = new Map<string, number>();
  const faces = new Map<string, number>();
  for (let i = 0; i < index.count; i += 3) {
    const keys = [keyOf(index.getX(i)), keyOf(index.getX(i + 1)), keyOf(index.getX(i + 2))].sort();
    const faceKey = keys.join("|");
    faces.set(faceKey, (faces.get(faceKey) ?? 0) + 1);
    for (let e = 0; e < 3; e++) {
      const a = keys[e]!;
      const b = keys[(e + 1) % 3]!;
      const edge = a < b ? `${a}|${b}` : `${b}|${a}`;
      edges.set(edge, (edges.get(edge) ?? 0) + 1);
    }
  }
  return {
    openEdges: [...edges.values()].filter((count) => count !== 2).length,
    duplicateFaces: [...faces.values()].filter((count) => count !== 1).length,
  };
}

function minimumWallM(mesh: THREE.Mesh, aircraft: ReturnType<typeof parseAircraftCatalog>["aircraft"][number]): number {
  mesh.updateMatrixWorld(true);
  let minWall = Number.POSITIVE_INFINITY;
  for (const prop of aircraft.visual.propellers) {
    for (let i = 0; i < 36; i++) {
      const angle = (i * 2 * Math.PI) / 36;
      const dirX = Math.cos(angle);
      const dirZ = Math.sin(angle);
      const hits = rayHits(mesh, prop.positionM[0], prop.positionM[2], dirX, dirZ);
      if (hits.length >= 2) minWall = Math.min(minWall, hits[1]! - hits[0]!);
    }
  }
  return minWall;
}

function rayHits(mesh: THREE.Mesh, ox: number, oz: number, dirX: number, dirZ: number): number[] {
  const position = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.getIndex();
  if (!index) return [];
  const hits: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let i = 0; i < index.count; i += 3) {
    a.fromBufferAttribute(position, index.getX(i)).applyMatrix4(mesh.matrixWorld);
    b.fromBufferAttribute(position, index.getX(i + 1)).applyMatrix4(mesh.matrixWorld);
    c.fromBufferAttribute(position, index.getX(i + 2)).applyMatrix4(mesh.matrixWorld);
    const normal = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    if (Math.abs(normal.y) > Math.hypot(normal.x, normal.z)) continue;
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const ex = q.x - p.x;
      const ez = q.z - p.z;
      const denom = dirX * ez - dirZ * ex;
      if (Math.abs(denom) < 1e-12) continue;
      const t = ((p.x - ox) * ez - (p.z - oz) * ex) / denom;
      const u = ((p.x - ox) * dirZ - (p.z - oz) * dirX) / denom;
      if (t > 1e-6 && u >= -1e-5 && u <= 1 + 1e-5) hits.push(t);
    }
  }
  hits.sort((left, right) => left - right);
  const unique: number[] = [];
  for (const hit of hits) {
      if (unique.length === 0 || Math.abs(hit - unique[unique.length - 1]!) > 1e-5) unique.push(hit);
  }
  return unique;
}

function modelFootprint(
  lod: THREE.Object3D,
  aircraft: ReturnType<typeof parseAircraftCatalog>["aircraft"][number],
): { width: number; length: number } {
  lod.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(lod);
  for (const prop of aircraft.visual.propellers) {
    const radius = prop.diameterM / 2;
    box.expandByPoint(new THREE.Vector3(prop.positionM[0] + radius, 0, prop.positionM[2]));
    box.expandByPoint(new THREE.Vector3(prop.positionM[0] - radius, 0, prop.positionM[2]));
    box.expandByPoint(new THREE.Vector3(prop.positionM[0], 0, prop.positionM[2] + radius));
    box.expandByPoint(new THREE.Vector3(prop.positionM[0], 0, prop.positionM[2] - radius));
  }
  return { width: box.max.x - box.min.x, length: box.max.z - box.min.z };
}

function bladeTipRadius(pivot: THREE.Object3D): number {
  return radialMax(pivot, "-blade-");
}

function meshMinY(root: THREE.Object3D, token: string): number {
  let min = Number.POSITIVE_INFINITY;
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.name.includes(token)) return;
    const position = obj.geometry.getAttribute("position");
    const vertex = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      vertex.fromBufferAttribute(position, i).applyMatrix4(obj.matrixWorld);
      min = Math.min(min, vertex.y);
    }
  });
  return min;
}

function blurRadius(pivot: THREE.Object3D): number {
  return radialMax(pivot, "-blur");
}

function radialMax(pivot: THREE.Object3D, token: string): number {
  pivot.updateMatrixWorld(true);
  const inverse = pivot.matrixWorld.clone().invert();
  let max = 0;
  pivot.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.name.includes(token)) return;
    const position = obj.geometry.getAttribute("position");
    const vertex = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      vertex.fromBufferAttribute(position, i).applyMatrix4(obj.matrixWorld).applyMatrix4(inverse);
      max = Math.max(max, Math.hypot(vertex.x, vertex.z));
    }
  });
  return max;
}

function inscribedClearance(shroud: THREE.Mesh, pivot: THREE.Object3D): number {
  shroud.updateMatrixWorld(true);
  pivot.updateMatrixWorld(true);
  const inverse = pivot.matrixWorld.clone().invert();
  const position = shroud.geometry.getAttribute("position");
  const index = shroud.geometry.getIndex();
  if (!index) return 0;
  let min = Number.POSITIVE_INFINITY;
  const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < index.count; i += 3) {
    for (let c = 0; c < 3; c++) {
      corners[c]!.fromBufferAttribute(position, index.getX(i + c)).applyMatrix4(shroud.matrixWorld).applyMatrix4(inverse);
    }
    if (corners.some((corner) => Math.hypot(corner.x, corner.z) > 0.08)) continue;
    min = Math.min(min, distanceToTriangle(corners[0]!, corners[1]!, corners[2]!));
  }
  return min;
}

function distanceToTriangle(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): number {
  return Math.min(distanceToSegment(a, b), distanceToSegment(b, c), distanceToSegment(c, a));
}

function distanceToSegment(a: THREE.Vector3, b: THREE.Vector3): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, -(a.x * dx + a.z * dz) / lengthSq));
  return Math.hypot(a.x + dx * t, a.z + dz * t);
}

function armOuterGap(arm: THREE.Mesh, shroud: THREE.Mesh, motor: [number, number, number]): number {
  arm.updateMatrixWorld(true);
  shroud.updateMatrixWorld(true);
  const span = Math.hypot(motor[0], motor[2]) || 1;
  const dir = new THREE.Vector3(motor[0] / span, 0, motor[2] / span);
  const position = arm.geometry.getAttribute("position");
  let armOuter = 0;
  const vertex = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i).applyMatrix4(arm.matrixWorld);
    armOuter = Math.max(armOuter, vertex.x * dir.x + vertex.z * dir.z);
  }
  const hits = rayHits(shroud, 0, 0, dir.x, dir.z);
  const shroudOuter = hits[hits.length - 1] ?? armOuter;
  return Math.abs(shroudOuter - armOuter);
}

function separateDuctsDisjoint(
  aircraft: ReturnType<typeof parseAircraftCatalog>["aircraft"][number],
  outerRadiusM: number,
): boolean {
  const props = aircraft.visual.propellers;
  for (let i = 0; i < props.length; i++) {
    for (let j = i + 1; j < props.length; j++) {
      const dx = props[i]!.positionM[0] - props[j]!.positionM[0];
      const dz = props[i]!.positionM[2] - props[j]!.positionM[2];
      const adjacent = Math.abs(dx) < 1e-6 || Math.abs(dz) < 1e-6;
      if (!adjacent) continue;
      if (Math.hypot(dx, dz) < 2 * outerRadiusM - 1e-6) return false;
    }
  }
  return true;
}
