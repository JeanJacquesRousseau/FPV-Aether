import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import * as THREE from "three";
import {
  bladeTipRadiusM,
  collectPropPivots,
  createProceduralAircraft,
  ductInnerRadiusM,
  updateAircraftVisual,
} from "../../src/render/aircraftVisual";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("procedural propeller animation", () => {
  it("spins propeller pivots on every LOD", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const aircraft = catalog.aircraft.find((craft) => craft.id === "generic-5-freestyle");
    if (!aircraft) throw new Error("missing freestyle");
    const model = createProceduralAircraft(aircraft);
    const pivots = collectPropPivots(model, aircraft);
    expect(pivots).toHaveLength(aircraft.visual.propellers.length * aircraft.visual.lods.length);

    const before = pivots.map((pivot) => pivot.quaternion.clone());
    updateAircraftVisual(
      { root: model, source: "procedural", propPivots: pivots },
      { armed: true, throttle: 0.8, dt: 0.05 },
      aircraft,
    );
    for (const [index, pivot] of pivots.entries()) {
      expect(pivot.quaternion.equals(before[index]!)).toBe(false);
    }

    const lodNames = new Set<string>();
    model.traverse((obj) => {
      if (obj.name.startsWith("lod-")) lodNames.add(obj.name);
    });
    expect([...lodNames].sort()).toEqual(["lod-0", "lod-1", "lod-2"]);
    for (const lodName of lodNames) {
      const lod = model.getObjectByName(lodName);
      const lodPivots = pivots.filter((pivot) => {
        let parent = pivot.parent;
        while (parent) {
          if (parent.name === lodName) return true;
          parent = parent.parent;
        }
        return false;
      });
      expect(lodPivots).toHaveLength(4);
      expect(lod).toBeTruthy();
    }
  });

  it("spins motors 0-3 clockwise, counterclockwise, counterclockwise, clockwise", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const expected = [
      { direction: "clockwise", rotationSign: -1 },
      { direction: "counterclockwise", rotationSign: 1 },
      { direction: "counterclockwise", rotationSign: 1 },
      { direction: "clockwise", rotationSign: -1 },
    ] as const;
    for (const aircraft of catalog.aircraft) {
      for (const prop of aircraft.visual.propellers) {
        expect(prop.direction).toBe(expected[prop.motorIndex]!.direction);
        expect(prop.rotationSign).toBe(expected[prop.motorIndex]!.rotationSign);
      }
      const model = createProceduralAircraft(aircraft);
      const pivot = model.getObjectByName("prop_0");
      if (!pivot) throw new Error("missing prop_0");
      const before = pivot.quaternion.clone();
      updateAircraftVisual(
        { root: model, source: "procedural", propPivots: collectPropPivots(model, aircraft) },
        { armed: true, throttle: 0.5, dt: 0.05 },
        aircraft,
      );
      expect(pivot.quaternion.equals(before)).toBe(false);
      const spun = new THREE.Vector3(1, 0, 0).applyQuaternion(pivot.quaternion);
      // Clockwise viewed from above moves local +X toward +Z.
      expect(spun.z).toBeGreaterThan(0);
    }
  });

  it("raises the leading edge on every aircraft, LOD, and props-out layout", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    expect(catalog.aircraft).toHaveLength(23);
    for (const aircraft of catalog.aircraft) {
      assertPositivePitch(aircraft);
      assertPositivePitch(propsOut(aircraft));
    }
  });

  it("places every blade root at 0.12 D and every tip at the allowed radius", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    expect(catalog.aircraft).toHaveLength(23);
    for (const aircraft of catalog.aircraft) {
      const model = createProceduralAircraft(aircraft);
      for (const level of [0, 1, 2]) {
        const lod = model.getObjectByName(`lod-${level}`);
        if (!lod) throw new Error(`${aircraft.id} missing lod-${level}`);
        for (const prop of aircraft.visual.propellers) {
          const pivot = lod.getObjectByName(prop.node);
          if (!pivot) throw new Error(`${aircraft.id} missing ${prop.node} on lod-${level}`);
          const hub = prop.diameterM * 0.12;
          const tip = bladeTipRadiusM(aircraft, prop.diameterM);
          const tolerance = prop.diameterM * 0.005;
          const measured = bladeRadii(pivot);
          expect(measured.blades).toBe(prop.blades);
          expect(measured.root).toBeGreaterThan(hub - tolerance);
          expect(measured.root).toBeLessThan(hub + tolerance);
          expect(measured.tip).toBeGreaterThan(tip - tolerance);
          expect(measured.tip).toBeLessThan(tip + tolerance);
          expect(prop.diameterM).toBe(aircraft.physics.geometry.propDiameterM);
        }
      }
    }
  });

  it("keeps every ducted blade tip inside the duct inner radius", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const ducted = catalog.aircraft.filter((aircraft) => aircraft.visual.ducts);
    expect(ducted).toHaveLength(8);
    for (const aircraft of ducted) {
      const model = createProceduralAircraft(aircraft);
      for (const level of [0, 1, 2]) {
        const lod = model.getObjectByName(`lod-${level}`);
        if (!lod) throw new Error(`${aircraft.id} missing lod-${level}`);
        for (const prop of aircraft.visual.propellers) {
          const pivot = lod.getObjectByName(prop.node);
          if (!pivot) throw new Error(`${aircraft.id} missing ${prop.node} on lod-${level}`);
          const inner = ductInnerRadiusM(aircraft, prop.diameterM);
          const measured = bladeRadii(pivot);
          expect(measured.tip, `${aircraft.id} lod-${level} ${prop.node}`).toBeLessThan(inner);
          expect(prop.diameterM).toBe(aircraft.physics.geometry.propDiameterM);
        }
      }
    }
  });
});

function propsOut(aircraft: ReturnType<typeof parseAircraftCatalog>["aircraft"][number]) {
  return {
    ...aircraft,
    physics: {
      ...aircraft.physics,
      geometry: { ...aircraft.physics.geometry, propsIn: false },
    },
    visual: {
      ...aircraft.visual,
      propellers: aircraft.visual.propellers.map((prop) => ({
        ...prop,
        direction: (prop.direction === "clockwise" ? "counterclockwise" : "clockwise") as "clockwise" | "counterclockwise",
        rotationSign: (prop.rotationSign === 1 ? -1 : 1) as -1 | 1,
      })),
    },
  };
}

function assertPositivePitch(aircraft: ReturnType<typeof parseAircraftCatalog>["aircraft"][number]): void {
  const model = createProceduralAircraft(aircraft);
  for (const level of [0, 1, 2]) {
    const lod = model.getObjectByName(`lod-${level}`);
    if (!lod) throw new Error(`${aircraft.id} missing lod-${level}`);
    for (const prop of aircraft.visual.propellers) {
      const pivot = lod.getObjectByName(prop.node);
      if (!pivot) throw new Error(`${aircraft.id} missing ${prop.node} on lod-${level}`);
      const measured = bladePitch(pivot, prop.rotationSign);
      expect(measured.rootLeadMinusTrail, `${aircraft.id} lod-${level} ${prop.node} root`).toBeGreaterThan(0);
      expect(measured.tipLeadMinusTrail, `${aircraft.id} lod-${level} ${prop.node} tip`).toBeGreaterThan(0);
      expect(measured.rootPitchDeg, `${aircraft.id} lod-${level} ${prop.node} root pitch`).toBeGreaterThan(24);
      expect(measured.rootPitchDeg).toBeLessThan(34);
      expect(measured.tipPitchDeg, `${aircraft.id} lod-${level} ${prop.node} tip pitch`).toBeGreaterThan(7);
      expect(measured.tipPitchDeg).toBeLessThan(13);
    }
  }
}

function bladePitch(
  pivot: THREE.Object3D,
  rotationSign: number,
): { rootLeadMinusTrail: number; tipLeadMinusTrail: number; rootPitchDeg: number; tipPitchDeg: number } {
  pivot.updateMatrixWorld(true);
  const inverse = pivot.matrixWorld.clone().invert();
  const blades = pivot.getObjectByName(`${pivot.name}-blades`);
  if (!blades) throw new Error(`missing blades for ${pivot.name}`);
  const rootSamples: Array<{ leadMinusTrail: number; pitchDeg: number }> = [];
  const tipSamples: Array<{ leadMinusTrail: number; pitchDeg: number }> = [];

  for (const blade of blades.children) {
    const vertices: THREE.Vector3[] = [];
    blade.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const position = obj.geometry.getAttribute("position");
      const vertex = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        vertex.fromBufferAttribute(position, i).applyMatrix4(obj.matrixWorld).applyMatrix4(inverse);
        vertices.push(vertex.clone());
      }
    });
    const radii = vertices.map((vertex) => Math.hypot(vertex.x, vertex.z));
    const rootR = Math.min(...radii);
    const tipR = Math.max(...radii);
    rootSamples.push(stationPitch(vertices.filter((vertex) => Math.hypot(vertex.x, vertex.z) <= rootR + 1e-6), rotationSign));
    tipSamples.push(stationPitch(vertices.filter((vertex) => Math.hypot(vertex.x, vertex.z) >= tipR - 1e-6), rotationSign));
  }

  const average = (samples: Array<{ leadMinusTrail: number; pitchDeg: number }>, key: "leadMinusTrail" | "pitchDeg") =>
    samples.reduce((sum, sample) => sum + sample[key], 0) / samples.length;

  return {
    rootLeadMinusTrail: Math.min(...rootSamples.map((sample) => sample.leadMinusTrail)),
    tipLeadMinusTrail: Math.min(...tipSamples.map((sample) => sample.leadMinusTrail)),
    rootPitchDeg: average(rootSamples, "pitchDeg"),
    tipPitchDeg: average(tipSamples, "pitchDeg"),
  };
}

function stationPitch(
  vertices: THREE.Vector3[],
  rotationSign: number,
): { leadMinusTrail: number; pitchDeg: number } {
  const angles = vertices.map((vertex) => Math.atan2(vertex.z, vertex.x));
  const center = Math.atan2(
    angles.reduce((sum, angle) => sum + Math.sin(angle), 0),
    angles.reduce((sum, angle) => sum + Math.cos(angle), 0),
  );
  // Negative rotationSign is clockwise viewed from above and increases atan2(z, x).
  const motionSign = rotationSign < 0 ? 1 : -1;
  const leading: THREE.Vector3[] = [];
  const trailing: THREE.Vector3[] = [];
  for (const vertex of vertices) {
    let delta = Math.atan2(vertex.z, vertex.x) - center;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    if (delta * motionSign > 0) leading.push(vertex);
    else trailing.push(vertex);
  }
  if (leading.length === 0 || trailing.length === 0) {
    throw new Error("blade station is missing a leading or trailing edge");
  }
  const lead = centroid(leading);
  const trail = centroid(trailing);
  const leadMinusTrail = lead.y - trail.y;
  const chord = Math.hypot(lead.x - trail.x, lead.z - trail.z);
  return { leadMinusTrail, pitchDeg: (Math.atan2(leadMinusTrail, chord) * 180) / Math.PI };
}

function centroid(vertices: THREE.Vector3[]): THREE.Vector3 {
  const sum = new THREE.Vector3();
  for (const vertex of vertices) sum.add(vertex);
  return sum.multiplyScalar(1 / vertices.length);
}

function bladeRadii(pivot: THREE.Object3D): { blades: number; root: number; tip: number } {
  pivot.updateMatrixWorld(true);
  const hub = new THREE.Vector3();
  pivot.getWorldPosition(hub);
  const bladeRoot = pivot.getObjectByName(`${pivot.name}-blades`);
  if (!bladeRoot) return { blades: 0, root: 0, tip: 0 };
  let root = Number.POSITIVE_INFINITY;
  let tip = 0;
  for (const blade of bladeRoot.children) {
    blade.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const position = obj.geometry.getAttribute("position");
      const vertex = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        vertex.fromBufferAttribute(position, i).applyMatrix4(obj.matrixWorld);
        const radial = Math.hypot(vertex.x - hub.x, vertex.z - hub.z);
        root = Math.min(root, radial);
        tip = Math.max(tip, radial);
      }
    });
  }
  return { blades: bladeRoot.children.length, root, tip };
}
