import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog } from "../../src/data/aircraftCatalog";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("catalog generator round trip", () => {
  it("preserves unknown keys from the source catalog", () => {
    const source = JSON.parse(readFileSync(join(root, "data/drone-catalog.json"), "utf8")) as {
      qaRoundTripRoot?: string;
      aircraft: Array<{
        catalog: {
          rendering: {
            qaRoundTripRendering?: string;
            cameraMount: { qaRoundTripMount?: string };
            lods: Array<{ qaRoundTripLod?: string }>;
            lenses: Array<{ estimated?: boolean; qaRoundTripLens?: string }>;
          };
        };
      }>;
    };
    source.qaRoundTripRoot = "root-kept";
    const rendering = source.aircraft[0]!.catalog.rendering;
    rendering.qaRoundTripRendering = "rendering-kept";
    rendering.cameraMount.qaRoundTripMount = "mount-kept";
    rendering.lods[0]!.qaRoundTripLod = "lod-kept";
    rendering.lenses[0]!.qaRoundTripLens = "lens-kept";
    rendering.lenses[0]!.estimated = false;

    const work = mkdtempSync(join(tmpdir(), "aether-catalog-work-"));
    execFileSync("mkdir", ["-p", join(work, "data"), join(work, "public/data"), join(work, "scripts")]);
    writeFileSync(join(work, "data/drone-catalog.json"), JSON.stringify(source));
    writeFileSync(join(work, "scripts/build-aircraft-catalog.mjs"), readFileSync(join(root, "scripts/build-aircraft-catalog.mjs")));
    execFileSync("node", [join(work, "scripts/build-aircraft-catalog.mjs")], { cwd: work });

    const built = JSON.parse(readFileSync(join(work, "public/data/aircraft.json"), "utf8")) as {
      qaRoundTripRoot?: string;
      aircraft: Array<{
        visual: {
          qaRoundTripRendering?: string;
          lods: Array<{ qaRoundTripLod?: string }>;
        };
        camera: {
          qaRoundTripMount?: string;
          lenses: Array<{ estimated?: boolean; qaRoundTripLens?: string }>;
        };
      }>;
    };
    expect(built.qaRoundTripRoot).toBe("root-kept");
    expect(built.aircraft[0]?.visual.qaRoundTripRendering).toBe("rendering-kept");
    expect(built.aircraft[0]?.visual.lods[0]?.qaRoundTripLod).toBe("lod-kept");
    expect(built.aircraft[0]?.camera.qaRoundTripMount).toBe("mount-kept");
    expect(built.aircraft[0]?.camera.lenses[0]?.qaRoundTripLens).toBe("lens-kept");
    expect(built.aircraft[0]?.camera.lenses[0]?.estimated).toBe(false);

    const parsed = parseAircraftCatalog(built) as typeof built;
    expect(parsed.qaRoundTripRoot).toBe("root-kept");
    expect(parsed.aircraft[0]?.camera.lenses[0]?.estimated).toBe(false);
  });
});
