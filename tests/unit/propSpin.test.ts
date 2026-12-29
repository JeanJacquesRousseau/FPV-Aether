import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import * as THREE from "three";
import { collectPropPivots, createProceduralAircraft, updateAircraftVisual } from "../../src/render/aircraftVisual";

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

  it("places every blade root at 0.12 D and every tip at D/2", () => {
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
          const tip = prop.diameterM * 0.5;
          const tolerance = prop.diameterM * 0.005;
          const measured = bladeRadii(pivot);
          expect(measured.blades).toBe(prop.blades);
          expect(measured.root).toBeGreaterThan(hub - tolerance);
          expect(measured.root).toBeLessThan(hub + tolerance);
          expect(measured.tip).toBeGreaterThan(tip - tolerance);
          expect(measured.tip).toBeLessThan(tip + tolerance);
        }
      }
    }
  });
});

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
