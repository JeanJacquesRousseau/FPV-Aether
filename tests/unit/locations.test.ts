import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseLocationsCatalog, resolveSpawn } from "../../src/data/locationsCatalog";
import { spawnAltitudeM } from "../../src/coords/geo";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function readCatalog(): unknown {
  return JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8"));
}

describe("locations catalog", () => {
  it("includes the test field and four geodata locations", () => {
    const catalog = parseLocationsCatalog(readCatalog());
    expect(catalog.version).toBe(2);
    expect(catalog.locations.map((location) => location.id)).toEqual([
      "test-field",
      "puerto-plata",
      "cabarete",
      "montreal",
      "mtl-olympic-stadium",
    ]);
    const spawnIds = catalog.locations.flatMap((location) => location.spawns.map((spawn) => spawn.id));
    expect(spawnIds).toHaveLength(10);
    for (const location of catalog.locations) {
      expect(location.frame).toEqual({ world: "NED", body: "FRD", anchor: "origin" });
      expect(location).not.toHaveProperty("provisional");
      expect(location).not.toHaveProperty("spawn");
      expect(location.spawns.some((spawn) => spawn.id === location.defaultSpawnId)).toBe(true);
      if (location.kind === "geodata") {
        for (const spawn of location.spawns) {
          expect(spawn.lat).not.toBeNull();
          expect(spawn.lon).not.toBeNull();
          expect(spawn.terrainElevationM).toBeTypeOf("number");
          expect(spawn.altM).toBeCloseTo(spawnAltitudeM(spawn.terrainElevationM!, spawn.aglM), 5);
        }
      }
    }
    expect(resolveSpawn(catalog.locations[1]!).id).toBe("pp-fortaleza-san-felipe");
  });

  it("rejects a catalog that still uses a single spawn field", () => {
    const raw = readCatalog() as { locations: Array<Record<string, unknown>> };
    raw.locations[1]!.spawn = raw.locations[1]!.spawns;
    // Parser uses the v2 schema; a missing spawns array fails validation.
    delete raw.locations[1]!.spawns;
    expect(() => parseLocationsCatalog(raw)).toThrow();
  });
});
