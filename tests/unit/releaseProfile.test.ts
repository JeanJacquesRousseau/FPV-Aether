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
  releaseFlightModelOverride,
  sliceEnvironmentConfig,
  visibleAircraft,
  visibleLocations,
} from "../../src/release/profile";
import { PUERTO_PLATA_CALM_SUNNY } from "../../src/environment/releasePreset";
import { defaultPresetForLocation } from "../../src/environment/worldBridge";
import { configForPreset } from "../../src/environment/presetsUi";
import { createPresets } from "../../src/environment/presets";
import { EnvironmentModel } from "../../src/environment/environment";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";
import { localTimeToUtc, solarPosition } from "../../src/environment/solar";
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
    expect(slice.defaultSpawnId).toBe("pp-malecon-promenade");
    expect(slice.spawns.map((item) => item.id)).toEqual([
      "pp-malecon-promenade",
      "pp-malecon-east",
      "pp-malecon-west",
    ]);
    expect(visibleLocations(locations, true).find((item) => item.id === "puerto-plata")!.spawns.map((item) => item.id)).toEqual([
      "pp-malecon-promenade",
      "pp-malecon-east",
      "pp-malecon-west",
      "pp-fortaleza-approach",
      "pp-puntilla-overlook",
      "pp-long-beach",
    ]);
    expect(slice.spawns.some((item) => item.id === "pp-fortaleza-san-felipe")).toBe(false);
    expect(releaseFlightModelOverride("?flightModel=placeholder-quad", false)).toBeNull();
    expect(releaseFlightModelOverride("?dev=1&flightModel=placeholder-quad", true)).toBe("placeholder-quad");
    expect(RELEASE_PROFILE.summary).toBe("DJI FPV · Puerto Plata Malecón · Calm & sunny");
    expect(RELEASE_PROFILE.weatherPresetId).toBe("puerto-plata-calm-sunny");
    expect(defaultPresetForLocation("puerto-plata")).toBe(PUERTO_PLATA_CALM_SUNNY.id);
    expect(createPresets().some((preset) => preset.id === "puerto-plata-trades")).toBe(true);
    expect(configForPreset(PUERTO_PLATA_CALM_SUNNY.id, ENVIRONMENT_LOCATIONS["puerto-plata"]).id).toBe(
      PUERTO_PLATA_CALM_SUNNY.id,
    );
    expect(RELEASE_PROFILE.localDate).toBe("2026-01-15");
    expect(RELEASE_PROFILE.localHour).toBe(9);
    expect(RELEASE_PROFILE.timeScale).toBe(0);
    expect(RELEASE_PROFILE.realTime).toBe(false);
    expect(RELEASE_PROFILE.densityKgM3).toBe(1.182615);
    expect(RELEASE_PROFILE.weatherPresetId).toBe(PUERTO_PLATA_CALM_SUNNY.id);
  });

  it("keeps the Maps hero Malecón and Fortaleza coordinates", () => {
    expect(RELEASE_PROFILE.spawns[0]).toMatchObject({
      id: "pp-malecon-promenade",
      lat: 19.79810309,
      lon: -70.68682372,
      headingDeg: 305,
      aglM: 2.5,
      mapsTerrainElevationM: 12.5,
    });
    expect(RELEASE_PROFILE.spawns[1]).toMatchObject({
      id: "pp-malecon-east",
      lat: 19.79684555,
      lon: -70.68501788,
      headingDeg: 310,
      aglM: 3,
    });
    expect(RELEASE_PROFILE.spawns[2]).toMatchObject({
      id: "pp-malecon-west",
      lat: 19.79862818,
      lon: -70.68884996,
      headingDeg: 300,
      aglM: 3,
    });
    expect(RELEASE_PROFILE.spawns.some((spawn) => spawn.id === "pp-fortaleza-san-felipe")).toBe(false);
    expect(RELEASE_PROFILE.defaultSpawnId).toBe("pp-malecon-promenade");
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
    expect(applyReleaseSpawns(puerto).spawns).toHaveLength(3);
    expect(applyReleaseSpawns(puerto, true).spawns).toHaveLength(6);
    expect(visibleLocations(locations, false)[0]!.spawns).toHaveLength(3);
    expect(puerto.spawns.length).toBeGreaterThan(2);
  });

  it("starts the slice on calm air, the pinned density, and the 15 January 09:00 sun", () => {
    const config = sliceEnvironmentConfig();
    expect(config.wind.speed10Mps).toBe(0);
    expect(config.wind.gust10Mps).toBe(0);
    expect(config.wind.turbulenceEnabled).toBe(false);
    expect(config.visual.visibilityM).toBe(50000);
    const model = new EnvironmentModel(config);
    model.setWorld({
      origin: ENVIRONMENT_LOCATIONS["puerto-plata"].origin,
      locationId: "puerto-plata",
    });
    const sample = model.sample(0, { x: 0, y: 0, z: 0 });
    expect(sample.windNed).toEqual({ x: 0, y: 0, z: 0 });
    expect(sample.density).toBe(PUERTO_PLATA_CALM_SUNNY.atmosphere.densityKgM3);
    const utc = localTimeToUtc("2026-01-15", 9, "America/Santo_Domingo");
    const sun = solarPosition(ENVIRONMENT_LOCATIONS["puerto-plata"], utc);
    expect(sun.elevationDeg).toBeCloseTo(20.051, 2);
    expect(sun.azimuthDeg).toBeCloseTo(122.548, 2);
  });
});
