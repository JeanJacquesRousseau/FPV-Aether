import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function readCatalog(): unknown {
  return JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8"));
}

describe("locations catalog", () => {
  it("includes the test field and the three provisional real-world sites", () => {
    const catalog = parseLocationsCatalog(readCatalog());
    expect(catalog.locations.map((location) => location.id)).toEqual([
      "test-field",
      "puerto-plata",
      "cabarete",
      "montreal",
    ]);
    for (const location of catalog.locations) {
      if (location.kind === "tiles3d") {
        expect(location.provisional).toBe(true);
        expect(location.spawn.lat).not.toBeNull();
        expect(location.spawn.lon).not.toBeNull();
      }
    }
  });

  it("rejects a tiles location that is not marked provisional", () => {
    const raw = readCatalog() as { locations: Array<Record<string, unknown>> };
    raw.locations[1]!.provisional = false;
    expect(() => parseLocationsCatalog(raw)).toThrow(/provisional/);
  });
});
