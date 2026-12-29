import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function readCatalog(): unknown {
  return JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8"));
}

describe("aircraft catalog", () => {
  it("accepts the seeded catalog", () => {
    const catalog = parseAircraftCatalog(readCatalog());
    const ids = catalog.aircraft.map((craft) => craft.id);
    expect(ids).toEqual([
      "dji-avata-2",
      "dji-fpv",
      "dji-mini-3",
      "freestyle-5in",
      "cinewhoop-3in",
      "tinywhoop-65mm",
      "longrange-7in",
    ]);
    for (const craft of catalog.aircraft) {
      expect(craft.placeholder).toBe(true);
      expect(craft.notes.toLowerCase()).toContain("placeholder");
      expect(craft.flightModelId).toBe("placeholder-quad");
      expect(craft.modelAsset).toBeUndefined();
    }
    const mini = catalog.aircraft.find((craft) => craft.id === "dji-mini-3");
    expect(mini?.massKg).toBe(0.248);
    expect(mini?.camera.fovHorizontalDeg).toBe(82.1);
    expect(mini?.maxSpeedMs).toEqual({ ascent: 5, descent: 3.5, horizontal: 16 });
    expect(mini?.dimensionsMm?.unfoldedWithPropellersLwh).toEqual([251, 362, 72]);
    expect(mini?.specSource).toBe("https://www.dji.com/mini-3/specs");
  });

  it("accepts an optional glTF model asset path", () => {
    const raw = readCatalog() as { aircraft: Array<Record<string, unknown>> };
    raw.aircraft[0]!.modelAsset = "/models/avata-2.glb";
    const catalog = parseAircraftCatalog(raw);
    expect(catalog.aircraft[0]?.modelAsset).toBe("/models/avata-2.glb");
  });

  it("rejects a catalog missing required physics fields", () => {
    const raw = readCatalog() as { aircraft: Array<Record<string, unknown>> };
    delete raw.aircraft[0]!.massKg;
    expect(() => parseAircraftCatalog(raw)).toThrow();
  });

  it("rejects duplicate aircraft ids", () => {
    const raw = readCatalog() as { aircraft: Array<Record<string, unknown>> };
    raw.aircraft[1]!.id = raw.aircraft[0]!.id;
    expect(() => parseAircraftCatalog(raw)).toThrow(/Duplicate aircraft id/);
  });
});
