import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
import * as THREE from "three";
import { collectPropPivots, createProceduralAircraft, updateAircraftVisual } from "../../src/render/aircraftVisual";
import type { AircraftDefinition } from "../../src/data/aircraftCatalog";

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

  it("counts one outward blade tip per blade on every LOD", () => {
    const catalog = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const base = catalog.aircraft.find((craft) => craft.id === "generic-5-freestyle");
    if (!base) throw new Error("missing freestyle");

    for (const blades of [2, 3, 4]) {
      const aircraft = withBladeCount(base, blades);
      const model = createProceduralAircraft(aircraft);
      const diameter = aircraft.visual.propellers[0]!.diameterM;
      const tipRadius = diameter * 0.46;
      for (const level of [0, 1, 2]) {
        const lod = model.getObjectByName(`lod-${level}`);
        if (!lod) throw new Error(`missing lod-${level}`);
        const pivot = lod.getObjectByName("prop_0");
        if (!pivot) throw new Error(`missing prop_0 on lod-${level}`);
        const tips = bladeTips(pivot, tipRadius);
        expect(tips).toHaveLength(blades);
        for (const tip of tips) {
          expect(tip.radius).toBeGreaterThan(tipRadius * 0.95);
          expect(tip.radius).toBeLessThan(tipRadius * 1.05);
          expect(tip.inward).toBeGreaterThan(-tipRadius * 0.05);
        }
      }
    }
  });
});

function withBladeCount(aircraft: AircraftDefinition, blades: number): AircraftDefinition {
  return {
    ...aircraft,
    visual: {
      ...aircraft.visual,
      propellers: aircraft.visual.propellers.map((prop) => ({ ...prop, blades })),
    },
  };
}

function bladeTips(pivot: THREE.Object3D, tipRadius: number): Array<{ radius: number; inward: number }> {
  pivot.updateMatrixWorld(true);
  const hub = new THREE.Vector3();
  pivot.getWorldPosition(hub);
  const tips: Array<{ radius: number; inward: number }> = [];
  const bladeRoot = pivot.getObjectByName(`${pivot.name}-blades`);
  if (!bladeRoot) return tips;
  for (const bladeGroup of bladeRoot.children) {
    let farthest = 0;
    let tipAngle = 0;
    const samples: THREE.Vector3[] = [];
    bladeGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const position = obj.geometry.getAttribute("position");
      const vertex = new THREE.Vector3();
      for (let i = 0; i < position.count; i++) {
        vertex.fromBufferAttribute(position, i).applyMatrix4(obj.matrixWorld);
        const local = vertex.clone().sub(hub);
        samples.push(local);
        const radial = Math.hypot(local.x, local.z);
        if (radial > farthest) {
          farthest = radial;
          tipAngle = Math.atan2(local.z, local.x);
        }
      }
    });
    const axis = new THREE.Vector3(Math.cos(tipAngle), 0, Math.sin(tipAngle));
    let inward = 0;
    for (const sample of samples) {
      inward = Math.min(inward, sample.dot(axis));
    }
    if (Math.abs(farthest - tipRadius) <= tipRadius * 0.08) tips.push({ radius: farthest, inward });
  }
  return tips;
}
