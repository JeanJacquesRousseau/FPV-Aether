import { describe, expect, it } from "vitest";
import {
  PUERTO_PLATA_CALM_SUNNY, clearSkyLighting, toneMappingExposureForEv100, koschmiederVisibilityM,
  aerialTransmittance, coxMunkSlopeVariance, waterFresnel, deepWaterWavelengthM, shoreFoam,
  shallowWeight, FPV_SHADOW_LAYOUTS, practicalSplits, releaseCalmSunny, resolvePresetForLocation,
  solarPosition, localTimeToUtc, ENVIRONMENT_LOCATIONS, EnvironmentModel, createNeutralTestConfig,
} from "../../src/environment";
import { sampleAtmosphere } from "../../src/environment/atmosphere";

const sky = {
  aod550: PUERTO_PLATA_CALM_SUNNY.sky.aod550,
  angstromAlpha: PUERTO_PLATA_CALM_SUNNY.sky.angstromAlpha,
  aerosolSingleScatteringAlbedo: PUERTO_PLATA_CALM_SUNNY.sky.aerosolSingleScatteringAlbedo,
  ozoneDobson: PUERTO_PLATA_CALM_SUNNY.sky.ozoneDobson,
  pressureHpa: PUERTO_PLATA_CALM_SUNNY.atmosphere.pressurePa / 100,
  groundAlbedo: PUERTO_PLATA_CALM_SUNNY.sky.groundAlbedo,
};

// NOAA Global Monitoring Laboratory solar calculator (gml.noaa.gov/grad/solcalc), its own main.js
// evaluated at the Puerto Plata origin, 19.804147 N, 70.695883 W, UTC-4. Apparent elevation.
const NOAA: ReadonlyArray<readonly [string, number, number, number]> = [
  ["2026-01-15", 9, 20.0951103918, 122.5483892565],
  ["2026-01-15", 8, 7.8244824005, 115.7424016719],
  ["2026-01-15", 12, 47.2214549963, 161.9103279255],
  ["2026-01-15", 16.5, 22.9685429492, 235.5318865012],
  ["2026-06-21", 13, 84.9105056692, 316.2231092507],
  ["2026-12-21", 7.5, 3.0437825069, 116.1615429074],
  ["2026-03-20", 17, 25.8466407248, 260.0945183419],
];

describe("Puerto Plata calm and sunny release preset", () => {
  const pp = ENVIRONMENT_LOCATIONS["puerto-plata"];

  it("matches the NOAA solar calculator apparent elevation and azimuth within 0.01 degrees", () => {
    for (const [date, hour, elev, az] of NOAA) {
      const s = solarPosition(pp, localTimeToUtc(date, hour, "America/Santo_Domingo"));
      expect(Math.abs(s.apparentElevationDeg - elev)).toBeLessThan(0.01);
      expect(Math.abs(s.azimuthDeg - az)).toBeLessThan(0.01);
    }
  });

  it("stores the default sun position", () => {
    const r = PUERTO_PLATA_CALM_SUNNY;
    const s = solarPosition(pp, localTimeToUtc(r.sun.localDate, 9, r.timeZone));
    expect(s.elevationDeg).toBeCloseTo(r.sun.elevationGeometricDeg, 3);
    expect(s.apparentElevationDeg).toBeCloseTo(r.sun.elevationApparentDeg, 3);
    expect(s.azimuthDeg).toBeCloseTo(r.sun.azimuthDeg, 3);
  });

  it("builds the release physics config", () => {
    const preset = releaseCalmSunny();
    expect(preset.date).toBe("2026-01-15");
    expect(preset.hour).toBe(9);
    const c = resolvePresetForLocation(preset, pp, preset.hour);
    expect(c.wind.speed10Mps).toBe(0);
    expect(c.wind.turbulenceEnabled).toBe(false);
    expect(c.atmosphere.pressurePa).toBe(101614.5);
    const a = sampleAtmosphere(9.5, c.atmosphere, { temperatureK: 0, pressurePa: 0, densityKgM3: 0 });
    expect(a.densityKgM3).toBeCloseTo(1.182615, 6);
    expect(PUERTO_PLATA_CALM_SUNNY.atmosphere.densityKgM3).toBe(1.182615);
    const model = new EnvironmentModel(c);
    const out = model.sample(0, { x: -649.5, y: 951.7, z: -9.5 });
    expect(out.windNed.x).toBe(0);
    expect(out.windNed.y).toBe(0);
    expect(out.density).toBeCloseTo(PUERTO_PLATA_CALM_SUNNY.atmosphere.densityKgM3, 6);
  });

  it("leaves the neutral fixture bitwise identical to calm ISA", () => {
    const n = new EnvironmentModel(createNeutralTestConfig());
    expect(n.sample(0, { x: 0, y: 0, z: 0 }).density).toBe(1.225);
  });

  it("computes clear-sky lighting at the default sun", () => {
    const l = clearSkyLighting(PUERTO_PLATA_CALM_SUNNY.sun.elevationApparentDeg, sky);
    expect(l.airMass).toBeCloseTo(2.89, 2);
    expect(l.directNormalLux).toBeGreaterThan(65000);
    expect(l.directNormalLux).toBeLessThan(82000);
    expect(l.sunColourLinear[0]).toBeGreaterThan(l.sunColourLinear[2]);
    expect(l.skyColourLinear[2]).toBeGreaterThan(l.skyColourLinear[0]);
    expect(l.ev100).toBeGreaterThan(13.5);
    expect(l.ev100).toBeLessThan(15.2);
    expect(toneMappingExposureForEv100(14)).toBeCloseTo(5.0863e-5, 9);
    console.log("clearSky", JSON.stringify(l));
  });

  it("gives long visibility and correct haze toward Pico Isabel de Torres", () => {
    const v = koschmiederVisibilityM(sky);
    expect(v).toBeGreaterThan(40000);
    expect(v).toBeLessThan(70000);
    const t = aerialTransmittance(4900, 10, sky);
    expect(t).toBeGreaterThan(0.6);
    expect(t).toBeLessThan(0.75);
    console.log("visibility", v, "transmittance 4.9 km", t);
  });

  it("models calm sea optics", () => {
    expect(coxMunkSlopeVariance(0).total).toBeCloseTo(0.003, 12);
    expect(waterFresnel(1)).toBeCloseTo(0.0204, 6);
    expect(waterFresnel(0)).toBeCloseTo(1, 6);
    expect(deepWaterWavelengthM(8)).toBeCloseTo(99.9, 0);
    expect(shoreFoam(0.6, 0.5)).toBe(1);
    expect(shoreFoam(0.6, 2)).toBe(0);
    expect(shallowWeight(0.2, 0.5, 8)).toBe(1);
    expect(shallowWeight(9, 0.5, 8)).toBe(0);
  });

  it("defines shadow cascades for low FPV", () => {
    expect(FPV_SHADOW_LAYOUTS.medium.splitsM).toEqual([18, 60, 180]);
    const s = practicalSplits(0.5, 180, 3);
    expect(s[2]).toBeCloseTo(180, 6);
    expect(s[0]!).toBeLessThan(s[1]!);
  });
});

import { DJI_FPV_EV100_MAX, DJI_FPV_EV100_MIN, clampSceneEvToDjiFpv } from "../../src/environment";

describe("DJI FPV camera exposure range", () => {
  it("spans f/2.8, ISO 100–12800 and 1/50–1/8000 s", () => {
    expect(DJI_FPV_EV100_MAX).toBeCloseTo(15.9366, 3);
    expect(DJI_FPV_EV100_MIN).toBeCloseTo(1.6147, 3);
    expect(clampSceneEvToDjiFpv(18)).toBeCloseTo(DJI_FPV_EV100_MAX, 6);
    expect(clampSceneEvToDjiFpv(-2)).toBeCloseTo(DJI_FPV_EV100_MIN, 6);
    expect(clampSceneEvToDjiFpv(14)).toBe(14);
  });
});

describe("Clear-sky irradiance at the default sun", () => {
  it("keeps diffuse horizontal illuminance and the diffuse fraction in the clear-sky range", () => {
    const l = clearSkyLighting(PUERTO_PLATA_CALM_SUNNY.sun.elevationApparentDeg, sky);
    expect(l.diffuseHorizontalLux).toBeGreaterThan(12000);
    expect(l.diffuseHorizontalLux).toBeLessThan(20000);
    const frac = l.diffuseHorizontalLux / l.globalHorizontalLux;
    expect(frac).toBeGreaterThan(0.30);
    expect(frac).toBeLessThan(0.40);
    expect(l.directNormalLux).toBeGreaterThan(65000);
    expect(l.directNormalLux).toBeLessThan(82000);
    // Skylight chromaticity is the diffuse irradiance, not that spectrum weighted by optical depth again.
    expect(l.skyColourLinear[2]).toBeLessThan(1.8);
    expect(l.skyColourLinear[2]).toBeGreaterThan(l.skyColourLinear[0]);
  });
});
