import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseAircraftCatalog, selectableAircraft } from "../../src/data/aircraftCatalog";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import {
  RELEASE_PROFILE,
  applyReleaseSpawns,
  isDevCatalogEnabled,
  visibleAircraft,
  visibleLocations,
} from "../../src/release/profile";
import { headingDegToYawRad } from "../../src/coords/geo";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const aircraft = parseAircraftCatalog(JSON.parse(readFileSync(join(root, "public/data/aircraft.json"), "utf8")));
const locations = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));

describe("release profile", () => {
  it("exposes exactly the DJI FPV · Puerto Plata Malecón · Calm & sunny slice by default", () => {
    expect(isDevCatalogEnabled("", "")).toBe(false);
    expect(visibleAircraft(aircraft, false).map((item) => item.id)).toEqual(["dji-fpv"]);
    expect(visibleLocations(locations, false).map((item) => item.id)).toEqual(["puerto-plata"]);
    const slice = visibleLocations(locations, false)[0]!;
    expect(slice.defaultSpawnId).toBe("pp-malecon");
    expect(slice.spawns.map((item) => item.id)).toEqual(["pp-malecon", "pp-fortaleza-san-felipe"]);
    expect(RELEASE_PROFILE.summary).toBe("DJI FPV · Puerto Plata Malecón · Calm & sunny");
    expect(RELEASE_PROFILE.weatherPresetId).toBe("calm");
  });

  it("keeps the Maps provisional Malecón and Fortaleza coordinates", () => {
    const malecon = RELEASE_PROFILE.spawns[0]!;
    const fortaleza = RELEASE_PROFILE.spawns[1]!;
    expect(malecon).toMatchObject({
      id: "pp-malecon",
      lat: 19.79828,
      lon: -70.6868,
      headingDeg: 305,
      aglM: 10,
      mapsTerrainElevationM: 10.8,
    });
    expect(fortaleza).toMatchObject({
      id: "pp-fortaleza-san-felipe",
      lat: 19.804147,
      lon: -70.695883,
      headingDeg: 125,
      aglM: 30,
    });
    expect(headingDegToYawRad(90)).toBeCloseTo(Math.PI / 2, 12);
    expect(headingDegToYawRad(305)).toBeCloseTo((305 * Math.PI) / 180, 12);
  });

  it("restores the full catalog, maps, and weather in dev mode", () => {
    expect(isDevCatalogEnabled("?dev=1", "")).toBe(true);
    expect(isDevCatalogEnabled("", "1")).toBe(true);
    expect(visibleAircraft(aircraft, true).map((item) => item.id).sort()).toEqual(
      selectableAircraft(aircraft).map((item) => item.id).sort(),
    );
    expect(visibleLocations(locations, true).map((item) => item.id)).toEqual(
      locations.locations.map((item) => item.id),
    );
    expect(visibleAircraft(aircraft, true).length).toBeGreaterThan(1);
    expect(visibleLocations(locations, true).length).toBeGreaterThan(1);
  });

  it("does not delete hidden aircraft or maps from the shipped catalogs", () => {
    expect(aircraft.aircraft.some((item) => item.id === "dji-avata-2")).toBe(true);
    expect(locations.locations.some((item) => item.id === "cabarete")).toBe(true);
    const puerto = locations.locations.find((item) => item.id === "puerto-plata")!;
    expect(applyReleaseSpawns(puerto).spawns).toHaveLength(2);
    expect(puerto.spawns.length).toBeGreaterThan(2);
  });
});
