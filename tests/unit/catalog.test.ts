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
      expect(craft.visual.license).toBeNull();
      expect(craft.flightModelId).toBe("aether-physics-v1");
      expect(craft.camera.uptiltDeg).toBeGreaterThanOrEqual(-90);
      expect(craft.camera.uptiltDeg).toBeLessThanOrEqual(90);
    }

    const mini = catalog.aircraft.find((craft) => craft.id === "dji-mini-3");
    expect(mini?.massKg).toBe(0.248);
    expect(mini?.camera.fovHorizontalDeg).toBe(82.1);
    expect(mini?.camera.minTiltDeg).toBe(-90);
    expect(mini?.camera.maxTiltDeg).toBe(60);
    expect(mini?.djiEquivalent).toBeNull();
    expect(mini?.propSizeIn).toBeCloseTo(6, 5);
    expect(mini?.armLengthM).toBeCloseTo(0.1235, 6);
    expect(mini?.motorKv).toBe(2335);
    expect(mini?.physics.geometry.wheelbaseM).toBe(0.247);
    expect(mini?.physics.geometry.propDiameterM).toBe(0.1524);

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
    const avata = catalog.aircraft.find((craft) => craft.id === "dji-avata-2");
    expect(avata?.camera.minTiltDeg).toBe(-85);
    expect(avata?.camera.maxTiltDeg).toBe(80);
    const neo = catalog.aircraft.find((craft) => craft.id === "dji-neo");
    expect(neo?.camera.minTiltDeg).toBe(-90);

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

  it("pins current source-of-truth drag, kQ, and LiHV chemistry", () => {
    const source = JSON.parse(readFileSync(join(root, "data/drone-catalog.json"), "utf8")) as {
      aircraft: Array<{
        id: string;
        aero: { quadDrag: { x: number } };
        battery: { chemistry: string };
        propulsion: { kQ: number };
      }>;
    };
    const catalog = parseAircraftCatalog(readCatalog());
    const nazgulSource = source.aircraft.find((craft) => craft.id === "iflight-nazgul-evoque-f5-v3");
    const avataSource = source.aircraft.find((craft) => craft.id === "dji-avata-2");
    const nazgul = catalog.aircraft.find((craft) => craft.id === "iflight-nazgul-evoque-f5-v3");
    const avata = catalog.aircraft.find((craft) => craft.id === "dji-avata-2");
    expect(nazgul?.physics.aero.quadDrag.x).toBe(nazgulSource?.aero.quadDrag.x);
    expect(nazgul?.dragQuadratic).toBe(nazgulSource?.aero.quadDrag.x);
    expect(nazgulSource?.propulsion.kQ).toBe(2.5188e-8);
    expect(avataSource?.propulsion.kQ).toBe(4.8412e-9);
    expect(nazgul?.physics.propulsion.kQ).toBe(nazgulSource?.propulsion.kQ);
    expect(avata?.physics.propulsion.kQ).toBe(avataSource?.propulsion.kQ);
    for (const id of ["betafpv-air65", "generic-tiny-whoop"]) {
      expect(source.aircraft.find((craft) => craft.id === id)?.battery.chemistry).toBe("lihv");
      expect(catalog.aircraft.find((craft) => craft.id === id)?.physics.battery.chemistry).toBe("lihv");
    }
  });

  it("ships catalog physics that deep-equal the source file", () => {
    const source = JSON.parse(readFileSync(join(root, "data/drone-catalog.json"), "utf8")) as {
      aircraft: Array<Record<string, unknown> & { id: string; catalog: unknown }>;
    };
    const catalog = parseAircraftCatalog(readCatalog());
    expect(catalog.aircraft).toHaveLength(source.aircraft.length);
    for (const entry of source.aircraft) {
      const shipped = catalog.aircraft.find((craft) => craft.id === entry.id);
      const { catalog: _catalog, ...physics } = entry;
      expect(shipped?.physics).toEqual(physics);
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
