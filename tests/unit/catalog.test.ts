import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  findAircraft,
  parseAircraftCatalog,
  resolveAircraftId,
  selectableAircraft,
} from "../../src/data/aircraftCatalog";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

function readCatalog(): unknown {
  return JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8"));
}

function readSourceCatalog(): { aircraft: Array<{ id: string }> } {
  return JSON.parse(readFileSync(join(root, "data/drone-catalog.json"), "utf8")) as {
    aircraft: Array<{ id: string }>;
  };
}

describe("aircraft catalog", () => {
  it("validates the whole 23-aircraft catalog", () => {
    const catalog = parseAircraftCatalog(readCatalog());
    const source = readSourceCatalog();
    expect(catalog.version).toBe(2);
    expect(catalog.aircraft).toHaveLength(23);
    expect(catalog.aircraft.map((craft) => craft.id)).toEqual(source.aircraft.map((craft) => craft.id));
    expect(catalog.aircraft.filter((craft) => craft.active)).toHaveLength(22);
    expect(catalog.aircraft.find((craft) => craft.id === "dji-mini-4-pro")?.active).toBe(false);
    expect(selectableAircraft(catalog).map((craft) => craft.id)).not.toContain("dji-mini-4-pro");
    expect(selectableAircraft(catalog)[0]?.id).toBe("dji-avata-2");

    for (const craft of catalog.aircraft) {
      expect(craft.physics.id).toBe(craft.id);
      expect(craft.rates).toEqual(craft.physics.control.rates);
      expect(craft.visual.lods).toHaveLength(3);
      expect(craft.visual.propellers).toHaveLength(4);
      if (craft.id === "dji-fpv") {
        expect(craft.visual.license?.approved).toBe(true);
      } else {
        expect(craft.visual.license).toBeNull();
      }
      expect(craft.flightModelId).toBe("aether-physics-v1");
      expect(craft.camera.uptiltDeg).toBeGreaterThanOrEqual(-90);
      expect(craft.camera.uptiltDeg).toBeLessThanOrEqual(90);
    }

    const miniSource = JSON.parse(readFileSync(join(root, "data/drone-catalog.json"), "utf8")) as {
      aircraft: Array<{
        id: string;
        mass: { auwKg: number };
        geometry: { wheelbaseM: number; propDiameterM: number };
        propulsion: { motorKv: number };
        catalog: {
          djiEquivalent: string | null;
          rendering: { cameraMount: { minTiltDeg: number; maxTiltDeg: number; renderFovHorizontalDeg: number } };
        };
      }>;
    };
    const miniEntry = miniSource.aircraft.find((craft) => craft.id === "dji-mini-3");
    const mini = catalog.aircraft.find((craft) => craft.id === "dji-mini-3");
    expect(mini?.massKg).toBe(miniEntry?.mass.auwKg);
    expect(mini?.camera.fovHorizontalDeg).toBe(miniEntry?.catalog.rendering.cameraMount.renderFovHorizontalDeg);
    expect(mini?.camera.minTiltDeg).toBe(miniEntry?.catalog.rendering.cameraMount.minTiltDeg);
    expect(mini?.camera.maxTiltDeg).toBe(miniEntry?.catalog.rendering.cameraMount.maxTiltDeg);
    expect(mini?.djiEquivalent).toBe(miniEntry?.catalog.djiEquivalent ?? null);
    expect(mini?.propSizeIn).toBeCloseTo((miniEntry?.geometry.propDiameterM ?? 0) / 0.0254, 5);
    expect(mini?.armLengthM).toBeCloseTo((miniEntry?.geometry.wheelbaseM ?? 0) / 2, 6);
    expect(mini?.motorKv).toBe(miniEntry?.propulsion.motorKv);
    expect(mini?.physics.geometry.wheelbaseM).toBe(miniEntry?.geometry.wheelbaseM);
    expect(mini?.physics.geometry.propDiameterM).toBe(miniEntry?.geometry.propDiameterM);

    const race = catalog.aircraft.find((craft) => craft.id === "generic-5-race");
    expect(race?.djiEquivalent).toBeNull();
    const cine = catalog.aircraft.find((craft) => craft.id === "generic-3-cinewhoop");
    expect(cine?.djiEquivalent).toBe("dji-avata-2");
  });

  it("keeps unknown catalog keys instead of stripping them", () => {
    const raw = readCatalog() as { aircraft: Array<Record<string, unknown>>; extraRoot?: string };
    raw.extraRoot = "keep-me";
    raw.aircraft[0]!.futureField = "still-here";
    const catalog = parseAircraftCatalog(raw) as typeof raw & { extraRoot?: string };
    expect(catalog.extraRoot).toBe("keep-me");
    expect(catalog.aircraft[0]?.futureField).toBe("still-here");
  });

  it("rejects an external asset without an approved license", () => {
    const raw = readCatalog() as { aircraft: Array<Record<string, unknown>> };
    const visual = raw.aircraft[0]!.visual as { lods: Array<{ assetPath: string | null }>; license: unknown };
    visual.lods[0]!.assetPath = "/models/avata-2.glb";
    visual.license = null;
    expect(() => parseAircraftCatalog(raw)).toThrow(/approved visual.license/);
  });

  it("rejects noncommercial licenses", () => {
    const raw = readCatalog() as { aircraft: Array<Record<string, unknown>> };
    const visual = raw.aircraft[0]!.visual as { lods: Array<{ assetPath: string | null }>; license: unknown };
    visual.lods[0]!.assetPath = "/models/avata-2.glb";
    visual.license = {
      sourceUrl: "https://example.com/model",
      author: "Example",
      license: "CC BY-NC 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by-nc/4.0/",
      attribution: "Example model",
      approved: true,
    };
    expect(() => parseAircraftCatalog(raw)).toThrow(/Noncommercial or restricted license/);
  });

  it("accepts an approved CC BY asset license", () => {
    const raw = readCatalog() as { aircraft: Array<Record<string, unknown>> };
    const visual = raw.aircraft[0]!.visual as { lods: Array<{ assetPath: string | null }>; license: unknown };
    visual.lods[0]!.assetPath = "/models/avata-2.glb";
    visual.license = {
      sourceUrl: "https://example.com/model",
      author: "Example",
      license: "CC BY 4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      attribution: "Example model by Example, CC BY 4.0",
      approved: true,
    };
    const catalog = parseAircraftCatalog(raw);
    expect(catalog.aircraft[0]?.visual.lods[0]?.assetPath).toBe("/models/avata-2.glb");
  });

  it("resolves renamed seed ids, including the previous Mini 3 id", () => {
    const catalog = parseAircraftCatalog(readCatalog());
    expect(resolveAircraftId("dji-mini-fpv")).toBe("dji-mini-3");
    expect(resolveAircraftId("freestyle-5in")).toBe("generic-5-freestyle");
    expect(resolveAircraftId("cinewhoop-3in")).toBe("generic-3-cinewhoop");
    expect(resolveAircraftId("tinywhoop-65mm")).toBe("generic-tiny-whoop");
    expect(resolveAircraftId("longrange-7in")).toBe("generic-7-long-range");
    expect(findAircraft(catalog, "dji-mini-fpv")?.id).toBe("dji-mini-3");
    expect(findAircraft(catalog, "tinywhoop-65mm")?.name).toContain("Tiny Whoop");
  });

  it("accepts camera tilt from -90 to 90 and rejects values outside that range", () => {
    const catalog = parseAircraftCatalog(readCatalog());
    const source = JSON.parse(readFileSync(join(root, "data/drone-catalog.json"), "utf8")) as {
      aircraft: Array<{
        id: string;
        catalog: { rendering: { cameraMount: { minTiltDeg: number; maxTiltDeg: number } } };
      }>;
    };
    const avataMount = source.aircraft.find((craft) => craft.id === "dji-avata-2")?.catalog.rendering.cameraMount;
    const neoMount = source.aircraft.find((craft) => craft.id === "dji-neo")?.catalog.rendering.cameraMount;
    const avata = catalog.aircraft.find((craft) => craft.id === "dji-avata-2");
    expect(avata?.camera.minTiltDeg).toBe(avataMount?.minTiltDeg);
    expect(avata?.camera.maxTiltDeg).toBe(avataMount?.maxTiltDeg);
    const neo = catalog.aircraft.find((craft) => craft.id === "dji-neo");
    expect(neo?.camera.minTiltDeg).toBe(neoMount?.minTiltDeg);

    const raw = readCatalog() as { aircraft: Array<{ camera: { uptiltDeg: number; minTiltDeg: number; maxTiltDeg: number } }> };
    raw.aircraft[0]!.camera.uptiltDeg = -90;
    raw.aircraft[0]!.camera.minTiltDeg = -90;
    raw.aircraft[0]!.camera.maxTiltDeg = 60;
    expect(parseAircraftCatalog(raw).aircraft[0]?.camera.uptiltDeg).toBe(-90);
    raw.aircraft[0]!.camera.uptiltDeg = 60;
    expect(parseAircraftCatalog(raw).aircraft[0]?.camera.uptiltDeg).toBe(60);

    raw.aircraft[0]!.camera.uptiltDeg = 91;
    expect(() => parseAircraftCatalog(raw)).toThrow();
  });

  it("pins drag, kQ, chemistry, and thrust-to-weight from the source file", () => {
    const source = JSON.parse(readFileSync(join(root, "data/drone-catalog.json"), "utf8")) as {
      aircraft: Array<{
        id: string;
        aero: { quadDrag: { x: number } };
        battery: { chemistry: string };
        propulsion: { kQ: number };
        catalog: { derived: { thrustToWeight: number } };
      }>;
    };
    const catalog = parseAircraftCatalog(readCatalog()) as {
      aircraft: Array<{
        id: string;
        dragQuadratic: number;
        physics: { aero: { quadDrag: { x: number } }; propulsion: { kQ: number }; battery: { chemistry: string } };
        derived?: { thrustToWeight: number };
      }>;
    };
    for (const entry of source.aircraft) {
      const shipped = catalog.aircraft.find((craft) => craft.id === entry.id);
      expect(shipped?.physics.aero.quadDrag.x).toBe(entry.aero.quadDrag.x);
      expect(shipped?.dragQuadratic).toBe(entry.aero.quadDrag.x);
      expect(shipped?.physics.propulsion.kQ).toBe(entry.propulsion.kQ);
      expect(shipped?.physics.battery.chemistry).toBe(entry.battery.chemistry);
      expect(shipped?.derived?.thrustToWeight).toBe(entry.catalog.derived.thrustToWeight);
    }
  });

  it("ships a catalog that deep-equals the source file", () => {
    const source = JSON.parse(readFileSync(join(root, "data/drone-catalog.json"), "utf8")) as {
      aircraft: Array<Record<string, unknown> & { id: string; catalog: Record<string, unknown> }>;
    } & Record<string, unknown>;
    const shipped = JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")) as Record<string, unknown> & {
      aircraft: Array<Record<string, unknown> & { id: string; physics: Record<string, unknown> }>;
    };
    for (const [key, value] of Object.entries(source)) {
      if (key === "aircraft") continue;
      expect(shipped[key]).toEqual(value);
    }
    expect(shipped.aircraft).toHaveLength(source.aircraft.length);
    for (const entry of source.aircraft) {
      const raw = shipped.aircraft.find((craft) => craft.id === entry.id);
      const { catalog: sourceCatalog, ...physics } = entry;
      expect(raw?.physics).toEqual(physics);
      expect(raw?.derived).toEqual(sourceCatalog.derived);
      expect((raw?.visual as { ductGeometry?: unknown } | undefined)?.ductGeometry).toEqual(
        (sourceCatalog.rendering as { ductGeometry?: unknown } | undefined)?.ductGeometry,
      );
    }
    const fpv = shipped.aircraft.find((craft) => craft.id === "dji-fpv");
    const fpvSource = source.aircraft.find((craft) => craft.id === "dji-fpv");
    expect((fpv?.physics.aero as { quadDrag: { y: number } }).quadDrag.y).toBe(
      (fpvSource as unknown as { aero: { quadDrag: { y: number } } }).aero.quadDrag.y,
    );
  });

  it("ships catalog physics that deep-equal the source file", () => {
    const source = JSON.parse(readFileSync(join(root, "data/drone-catalog.json"), "utf8")) as {
      aircraft: Array<Record<string, unknown> & { id: string; catalog: Record<string, unknown> }>;
    };
    const shippedCatalog = JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")) as {
      aircraft: Array<Record<string, unknown> & { id: string; physics: unknown }>;
    };
    const catalog = parseAircraftCatalog(shippedCatalog);
    expect(catalog.aircraft).toHaveLength(source.aircraft.length);
    for (const entry of source.aircraft) {
      const shipped = catalog.aircraft.find((craft) => craft.id === entry.id);
      const raw = shippedCatalog.aircraft.find((craft) => craft.id === entry.id);
      const { catalog: sourceCatalog, ...physics } = entry;
      expect(shipped?.physics).toEqual(physics);
      expect(raw?.physics).toEqual(physics);
      expect(raw?.derived).toEqual(sourceCatalog.derived);
    }
  });

  it("rejects a catalog missing required physics fields", () => {
    const raw = readCatalog() as { aircraft: Array<Record<string, unknown>> };
    delete raw.aircraft[0]!.massKg;
    expect(() => parseAircraftCatalog(raw)).toThrow();
  });

  it("rejects duplicate aircraft ids", () => {
    const raw = readCatalog() as { aircraft: Array<Record<string, unknown>> };
    raw.aircraft[1]!.id = raw.aircraft[0]!.id;
    (raw.aircraft[1]!.physics as { id: string }).id = raw.aircraft[0]!.id as string;
    expect(() => parseAircraftCatalog(raw)).toThrow(/Duplicate aircraft id/);
  });
});
