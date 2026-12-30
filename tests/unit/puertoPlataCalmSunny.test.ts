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

import * as THREE from "three";
import { EnvironmentRenderer } from "../../src/render/environment/environmentRenderer";

function stubRenderer(): THREE.WebGLRenderer {
  return {
    shadowMap: { enabled: true },
    toneMapping: THREE.AgXToneMapping,
    toneMappingExposure: 1,
    setPixelRatio() {},
    getDrawingBufferSize(target: THREE.Vector2) { return target.set(16, 16); },
    setRenderTarget() {},
    render() {},
  } as unknown as THREE.WebGLRenderer;
}

function releaseScene() {
  const scene = new THREE.Scene();
  const renderer = stubRenderer();
  const env = new EnvironmentRenderer({ scene, renderer });
  const world = { getRoot: () => new THREE.Group() } as unknown as Parameters<EnvironmentRenderer["attachWorld"]>[0];
  env.attachWorld(world, ENVIRONMENT_LOCATIONS["puerto-plata"], "America/Santo_Domingo");
  env.setClock("2026-01-15", 9);
  env.applyReleaseLook(PUERTO_PLATA_CALM_SUNNY);
  const model = new EnvironmentModel(releaseCalmSunny().config);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(949.23, 3.09, 665.69);
  return { scene, renderer, env, model, camera };
}

// Three's AgX, ported from tonemapping_pars_fragment (column-major mat3 products).
type V3 = [number, number, number];
function mul(m: number[][], v: V3): V3 {
  // m given as GLSL columns
  return [0, 1, 2].map((r) => m[0]![r]! * v[0] + m[1]![r]! * v[1] + m[2]![r]! * v[2]) as V3;
}
function agx(color: V3, exposure: number): V3 {
  const inset = [[0.856627153315983, 0.137318972929847, 0.11189821299995], [0.0951212405381588, 0.761241990602591, 0.0767994186031903], [0.0482516061458583, 0.101439036467562, 0.811302368396859]];
  const outset = [[1.1271005818144368, -0.1413297634984383, -0.14132976349843826], [-0.11060664309660323, 1.157823702216272, -0.11060664309660294], [-0.016493938717834573, -0.016493938717834257, 1.2519364065950405]];
  const to2020 = [[0.6274, 0.0691, 0.0164], [0.3293, 0.9195, 0.0880], [0.0433, 0.0113, 0.8956]];
  const to709 = [[1.6605, -0.1246, -0.0182], [-0.5876, 1.1329, -0.1006], [-0.0728, -0.0083, 1.1187]];
  let c = color.map((x) => x * exposure) as V3;
  c = mul(inset, mul(to2020, c));
  c = c.map((x) => (Math.log2(Math.max(x, 1e-10)) + 12.47393) / (4.026069 + 12.47393)) as V3;
  c = c.map((x) => Math.min(1, Math.max(0, x))) as V3;
  c = c.map((x) => { const x2 = x * x, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232; }) as V3;
  c = mul(outset, c);
  c = c.map((x) => Math.pow(Math.max(0, x), 2.2)) as V3;
  c = mul(to709, c);
  return c.map((x) => Math.min(1, Math.max(0, x))) as V3;
}
function srgbEncode(x: number): number { return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055; }

describe("Release look in the production renderer", () => {
  it("aims the sun light at azimuth 122.5 deg and elevation 20.1 deg after the shadow target follows the camera", () => {
    const { scene, env, model, camera } = releaseScene();
    for (let i = 0; i < 3; i++) env.update(camera, i * 0.5, model, false, { x: 0, y: 0, z: 0 });
    const sun = scene.getObjectByName("environment-sun") as THREE.DirectionalLight;
    sun.updateMatrixWorld(true);
    sun.target.updateMatrixWorld(true);
    const p = sun.getWorldPosition(new THREE.Vector3());
    const t = sun.target.getWorldPosition(new THREE.Vector3());
    const v = p.sub(t).normalize();
    const elevation = THREE.MathUtils.radToDeg(Math.asin(v.y));
    const azimuth = (THREE.MathUtils.radToDeg(Math.atan2(v.x, -v.z)) + 360) % 360;
    expect(Math.abs(azimuth - 122.548)).toBeLessThan(0.05);
    expect(Math.abs(elevation - 20.095)).toBeLessThan(0.05);
    env.dispose();
  });

  it("updates the legacy sky without throwing once the release sky is active", () => {
    const { env, model, camera } = releaseScene();
    expect(() => {
      for (let i = 0; i < 5; i++) env.update(camera, i * 1.5, model, false, { x: 0, y: 0, z: 0 });
    }).not.toThrow();
    env.dispose();
  });

  it("keeps lights and exposure consistent, so sunlit terrain is visible and warm after AgX", () => {
    const { scene, renderer, env, model, camera } = releaseScene();
    // applyReleaseLook alone must not apply photometric exposure while the lights are still legacy.
    const legacySun = (scene.getObjectByName("environment-sun") as THREE.DirectionalLight).intensity;
    expect(legacySun).toBeLessThan(10);
    expect(renderer.toneMappingExposure).toBeGreaterThan(0.5);
    env.update(camera, 0, model, false, { x: 0, y: 0, z: 0 });
    const sun = scene.getObjectByName("environment-sun") as THREE.DirectionalLight;
    const hemi = scene.getObjectByName("environment-hemi") as THREE.HemisphereLight;
    expect(sun.intensity).toBeGreaterThan(10000);
    expect(renderer.toneMappingExposure).toBeLessThan(1e-3);
    // Flat ground, default slice terrain albedo 0x6d7f58 (sRGB), Lambert.
    const albedo = new THREE.Color(0x6d7f58);
    const e = THREE.MathUtils.degToRad(20.095);
    const direct: V3 = sun.color.toArray().map((c) => c * sun.intensity * Math.sin(e)) as V3;
    const sky: V3 = hemi.color.toArray().map((c) => c * hemi.intensity) as V3;
    const alb = albedo.toArray() as V3;
    const radiance = alb.map((a, i) => a * (direct[i]! + sky[i]!) / Math.PI) as V3;
    const mapped = agx(radiance, renderer.toneMappingExposure).map(srgbEncode) as V3;
    const lum = 0.2126 * mapped[0] + 0.7152 * mapped[1] + 0.0722 * mapped[2];
    expect(lum).toBeGreaterThan(0.25);
    expect(lum).toBeLessThan(0.85);
    // Same radiance with the legacy exposure of 1 would clip; the mixed state is what F11 fixed.
    const mixed = agx(alb.map((a) => a * (1.45 * Math.sin(e) + 1.05) / Math.PI) as V3, renderer.toneMappingExposure);
    expect(Math.max(...mixed)).toBeLessThan(0.05);
    env.dispose();
  });
});
