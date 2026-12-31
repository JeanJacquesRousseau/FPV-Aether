import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("release aircraft slice", () => {
  it("ships only the DJI FPV entry and matches the full catalog", () => {
    const full = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
    const slice = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft-slice.json"), "utf8")));
    const fpv = full.aircraft.find((item) => item.id === "dji-fpv");
    expect(slice.aircraft).toHaveLength(1);
    expect(slice.aircraft[0]?.id).toBe("dji-fpv");
    expect(slice.aircraft[0]).toEqual(fpv);
    expect(readFileSync(join(root, "public/data/aircraft-slice.json")).byteLength).toBeLessThan(80_000);
  });
});
