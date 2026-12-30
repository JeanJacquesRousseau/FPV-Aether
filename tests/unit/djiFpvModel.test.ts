import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import { cameraConfigFromMount } from "../../src/render/cameras";
import { buildDjiFpv, DJI_FPV_SPECS } from "@dji-fpv-builder";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function triInSweptCylinder(tri: THREE.Vector3[], cx: number, cz: number, radius: number, lo: number, hi: number): boolean {
  let poly = tri.map((point) => point.clone());
  for (const [planeY, sign] of [[lo, 1], [hi, -1]] as const) {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const ina = sign * (a.y - planeY) >= 0;
      const inb = sign * (b.y - planeY) >= 0;
      if (ina) out.push(a);
      if (ina !== inb) {
        const t = (planeY - a.y) / (b.y - a.y);
        out.push(a.clone().lerp(b, t));
      }
    }
    poly = out;
    if (!poly.length) return false;
  }
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length2 = dx * dx + dz * dz;
    let t = length2 ? ((cx - a.x) * dx + (cz - a.z) * dz) / length2 : 0;
    t = Math.max(0, Math.min(1, t));
    minD = Math.min(minD, Math.hypot(cx - (a.x + t * dx), cz - (a.z + t * dz)));
  }
  if (poly.length >= 3) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i]!;
      const b = poly[j]!;
      if ((a.z > cz) !== (b.z > cz) && cx < ((b.x - a.x) * (cz - a.z)) / (b.z - a.z) + a.x) inside = !inside;
    }
    if (inside) return true;
  }
  return minD < radius;
}

function isPropPart(object: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (/^prop_\d/.test(current.name) || current.name === "propellers") return true;
    current = current.parent;
  }
  return false;
}

function sweepIntersections(model: ReturnType<typeof buildDjiFpv>, level: 0 | 1 | 2): number {
  const group = model.lodGroups[level];
  group.updateWorldMatrix(true, true);
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const motor of DJI_FPV_SPECS.motors) {
    const blades = group.getObjectByName(motor.node)!.getObjectByName(`${motor.node}-blades`)!;
    blades.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const position = object.geometry.getAttribute("position");
      for (let i = 0; i < position.count; i++) {
        yMin = Math.min(yMin, position.getY(i));
        yMax = Math.max(yMax, position.getY(i));
      }
    });
  }
  let hits = 0;
  const diameter = DJI_FPV_SPECS.propDiameterM;
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || isPropPart(object)) return;
    const position = object.geometry.getAttribute("position");
    const index = object.geometry.index;
    const count = index ? index.count : position.count;
    const vertex = (k: number) => {
      const i = index ? index.getX(k) : k;
      return new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld);
    };
    for (const motor of DJI_FPV_SPECS.motors) {
      const [mx, my, mz] = motor.positionM;
      for (let k = 0; k < count; k += 3) {
        if (triInSweptCylinder([vertex(k), vertex(k + 1), vertex(k + 2)], mx, mz, diameter / 2, my + yMin, my + yMax)) {
          hits += 1;
        }
      }
    }
  });
  return hits;
}

describe("frozen DJI FPV model", () => {
  it("matches the with-props envelope, triangle counts, and prop sweep", () => {
    const model = buildDjiFpv({ includePointLights: false });
    const bounds = model.measureBounds({ includeProps: true, lodLevel: 0 });
    const within = (actualM: number, targetMm: number) => {
      const actualMm = actualM * 1000;
      expect(Math.abs(actualMm - targetMm) / targetMm).toBeLessThanOrEqual(0.01);
    };
    within(bounds.lengthM, 256.19);
    within(bounds.widthM, 314.08);
    within(bounds.heightM, 127.0);
    expect(model.getTriangleCounts()).toEqual({ lod0: 4850, lod1: 2872, lod2: 1172 });
    expect(sweepIntersections(model, 0)).toBe(0);
    expect(sweepIntersections(model, 1)).toBe(0);
    expect(sweepIntersections(model, 2)).toBe(0);
    const mount = model.cameraMount;
    expect(model.root.name).toBe("aircraft-dji-fpv");
    expect(mount.name).toBe("camera_mount");
    expect(mount.position.x).toBeCloseTo(0, 6);
    expect(mount.position.y).toBeCloseTo(0.008, 6);
    expect(mount.position.z).toBeCloseTo(-0.0955, 6);
    model.dispose();
  });

  it("places the FPV camera at the catalog cameraMount position", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const craft = catalog.aircraft.find((item) => item.id === "dji-fpv")!;
    const mount = (craft as typeof craft & { rendering?: { cameraMount?: { positionM: [number, number, number] } } }).rendering?.cameraMount ?? craft.camera;
    const config = cameraConfigFromMount(craft, null, null, craft.physics.geometry.wheelbaseM);
    expect(config.positionM).toEqual([0, 0.008, -0.0955]);
    expect(config.positionM).toEqual(mount.positionM);
    expect(config.uptiltDeg).toBe(0);
    expect(config.minTiltDeg).toBe(-50);
    expect(config.maxTiltDeg).toBe(58);
  });
});
