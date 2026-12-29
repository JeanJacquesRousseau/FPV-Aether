import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";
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
});
