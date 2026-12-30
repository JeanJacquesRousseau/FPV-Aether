import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import {
  localCivilToUtcMs, normalizeTimeOfDay, reflectionFadeProgress,
} from "../../src/environment/timeOfDay";
import { solarPosition } from "../../src/environment/solar";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";
import { clearSkyLighting } from "../../src/environment/clearSky";
import { PUERTO_PLATA_CALM_SUNNY } from "../../src/environment/releasePreset";
import { EnvironmentRenderer } from "../../src/render/environment/environmentRenderer";
import { EnvironmentModel } from "../../src/environment/environment";

const PP = ENVIRONMENT_LOCATIONS["puerto-plata"]!;
const AST = -4;

/**
 * NOAA solar calculator reference values (https://gml.noaa.gov/grad/solcalc/), Puerto Plata
 * 19.804147 N, 70.695883 W, AST. Geometric elevation and azimuth, degrees. Tolerance 0.05°
 * covers the difference between the NOAA calculator's rounding and this implementation.
 */
const NOAA = [
  { date: [2026, 1, 15], time: [9, 0], elevation: 20.051, azimuth: 122.548 },
  { date: [2026, 1, 15], time: [6, 30], elevation: -11.925, azimuth: 108.340 },
  { date: [2026, 1, 15], time: [7, 0], elevation: -5.271, azimuth: 110.524 },
  { date: [2026, 1, 15], time: [12, 0], elevation: 47.207, azimuth: 161.910 },
  { date: [2026, 1, 15], time: [17, 30], elevation: 10.802, azimuth: 242.847 },
  { date: [2026, 1, 15], time: [18, 30], elevation: -2.054, azimuth: 248.409 },
  { date: [2026, 1, 15], time: [22, 0], elevation: -49.706, azimuth: 260.610 },
  { date: [2026, 1, 15], time: [4, 0], elevation: -46.135, azimuth: 100.222 },
  { date: [2026, 6, 21], time: [6, 30], elevation: 4.579, azimuth: 66.717 },
  { date: [2026, 6, 21], time: [12, 0], elevation: 79.011, azimuth: 68.696 },
  { date: [2026, 6, 21], time: [18, 30], elevation: 10.959, azimuth: 291.153 },
  { date: [2026, 6, 21], time: [22, 0], elevation: -30.992, azimuth: 315.189 },
  { date: [2026, 6, 21], time: [0, 0], elevation: -45.416, azimuth: 345.381 },
] as const;

describe("time of day: sun position", () => {
  it("matches NOAA solar positions at Puerto Plata across the day and year", () => {
    for (const row of NOAA) {
      const utc = localCivilToUtcMs({
        year: row.date[0], month: row.date[1], day: row.date[2], hour: row.time[0], minute: row.time[1],
      }, AST);
      const s = solarPosition(PP, utc);
      expect(Math.abs(s.elevationDeg - row.elevation), `${row.date} ${row.time} el`).toBeLessThan(0.05);
      const dAz = Math.abs(((s.azimuthDeg - row.azimuth + 540) % 360) - 180);
      expect(dAz, `${row.date} ${row.time} az`).toBeLessThan(0.05);
    }
  });

  it("uses the fixed AST offset: 09:00 AST is 13:00 UTC", () => {
    expect(localCivilToUtcMs({ year: 2026, month: 1, day: 15, hour: 9, minute: 0 }, AST))
      .toBe(Date.UTC(2026, 0, 15, 13, 0));
  });

  it("reads a Date through its local wall-clock fields", () => {
    const d = new Date(2026, 0, 15, 18, 30);
    expect(normalizeTimeOfDay(d)).toEqual({ year: 2026, month: 1, day: 15, hour: 18, minute: 30 });
  });

  it("rejects invalid fields", () => {
    expect(() => normalizeTimeOfDay({ year: 2026, month: 13, day: 1, hour: 0, minute: 0 })).toThrow(RangeError);
    expect(() => normalizeTimeOfDay({ year: 2026, month: 1, day: 1, hour: 24, minute: 0 })).toThrow(RangeError);
  });
});

describe("reflection fade (F23-5)", () => {
  it("takes at least 8 rendered frames and at least 500 ms, stepping at most 1/8 per frame", () => {
    // Slow frames, 450 ms apart: no jump.
    let prev = 0;
    for (let f = 1; f <= 8; f++) {
      const p = reflectionFadeProgress(450 * f, f);
      expect(p - prev).toBeLessThanOrEqual(1 / 8 + 1e-12);
      if (f < 8) expect(p).toBeLessThan(1);
      prev = p;
    }
    expect(reflectionFadeProgress(450 * 8, 8)).toBe(1);
    // Fast frames, 16 ms apart: not done before 500 ms.
    expect(reflectionFadeProgress(16 * 8, 8)).toBeLessThan(1);
    expect(reflectionFadeProgress(499, 60)).toBeLessThan(1);
    expect(reflectionFadeProgress(500, 31)).toBe(1);
    expect(reflectionFadeProgress(5000, 7)).toBeLessThan(1);
  });
});

function fakeRenderer(): THREE.WebGLRenderer {
  return {
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    outputColorSpace: THREE.SRGBColorSpace,
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    shadowMap: { enabled: true },
    setPixelRatio() {},
    getDrawingBufferSize(target: THREE.Vector2) { return target.set(16, 16); },
    render() {},
  } as unknown as THREE.WebGLRenderer;
}

function setup() {
  const scene = new THREE.Scene();
  const renderer = fakeRenderer();
  const env = new EnvironmentRenderer({ scene, renderer });
  env.attachWorld({ getRoot: () => new THREE.Group() } as never, PP, "America/Santo_Domingo");
  env.applyReleaseLook(PUERTO_PLATA_CALM_SUNNY);
  env.setClock("2026-01-15", 9);
  let clock = 0;
  (env as unknown as { nowMs: () => number }).nowMs = () => clock;
  const model = new EnvironmentModel();
  const camera = new THREE.PerspectiveCamera();
  let sim = 0;
  const frame = (dt = 1 / 60, paused = false) => {
    clock += dt * 1000;
    if (!paused) sim += dt;
    env.update(camera, sim, model, paused, { x: 0, y: 0, z: 0 });
  };
  for (let i = 0; i < 5; i++) frame();
  return { env, renderer, frame, advanceClock: (ms: number) => { clock += ms; } };
}

describe("EnvironmentRenderer time-of-day API", () => {
  afterEach(() => vi.restoreAllMocks());

  it("sets the sun from location-local time and reports it", () => {
    const { env, frame } = setup();
    expect(env.getTimeOfDay()).toEqual({ year: 2026, month: 1, day: 15, hour: 9, minute: 0 });
    const seen: unknown[] = [];
    const off = env.onTimeOfDayChanged((t) => seen.push(t));
    env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 17, minute: 30 });
    frame();
    const s = env.getSunState();
    expect(s.geometricElevationDeg).toBeCloseTo(10.802, 1);
    expect(s.azimuthDeg).toBeCloseTo(242.847, 1);
    expect(seen).toEqual([{ year: 2026, month: 1, day: 15, hour: 17, minute: 30 }]);
    off();
    env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 18, minute: 30 });
    expect(seen).toHaveLength(1);
  });

  it("works across the full 24 h: night sun below the horizon, no direct light, finite colours", () => {
    const { env, frame, renderer } = setup();
    for (const [hour, minute] of [[22, 0], [4, 0], [0, 0], [23, 59]] as const) {
      env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour, minute });
      for (let i = 0; i < 3; i++) frame(1 / 60, true);
      const s = env.getSunState();
      expect(s.apparentElevationDeg).toBeLessThan(-20);
      expect(s.directSunLux).toBe(0);
      expect(s.skyDiffuseLux).toBeGreaterThan(0);
      expect(Number.isFinite(s.skyDiffuseLux)).toBe(true);
      expect(env.hemi.color.toArray().every(Number.isFinite)).toBe(true);
      expect(Number.isFinite(renderer.toneMappingExposure)).toBe(true);
      expect(s.ev100).toBeGreaterThanOrEqual(1.6);
    }
  });

  it("direct sun is zero once the upper limb has set", () => {
    const { env, frame } = setup();
    env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 18, minute: 30 }); // geometric −2.05°
    for (let i = 0; i < 3; i++) frame(1 / 60, true);
    expect(env.getSunState().directSunLux).toBe(0);
  });

  it("daytime exposure at 09:00 stays at the preset EV", () => {
    const { env, frame } = setup();
    for (let i = 0; i < 600; i++) frame();
    expect(env.getSunState().ev100).toBeCloseTo(14, 1);
  });

  it("slerps the sun with no per-frame step over 1° during a transition", () => {
    const { env, frame } = setup();
    env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 12, minute: 0 }, { transitionS: 3 });
    let prev = env.sunDirection();
    let maxStep = 0;
    for (let i = 0; i < 200; i++) {
      frame(1 / 60);
      const d = env.sunDirection();
      const dot = Math.min(1, Math.max(-1, prev.x * d.x + prev.y * d.y + prev.z * d.z));
      maxStep = Math.max(maxStep, Math.acos(dot) * 180 / Math.PI);
      prev = d;
    }
    expect(maxStep).toBeLessThanOrEqual(1);
    expect(env.getSunState().geometricElevationDeg).toBeCloseTo(47.207, 1);
  });

  it("crosses the horizon by cross-fade with no direction change while the sun is lit", () => {
    const { env, frame } = setup();
    env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 22, minute: 0 }, { transitionS: 3 });
    let prev = env.sunDirection();
    for (let i = 0; i < 200; i++) {
      frame(1 / 60);
      const d = env.sunDirection();
      const dot = Math.min(1, Math.max(-1, prev.x * d.x + prev.y * d.y + prev.z * d.z));
      const step = Math.acos(dot) * 180 / Math.PI;
      if (env.sun.intensity > 0.02 * 73751) expect(step).toBeLessThanOrEqual(1);
      prev = d;
    }
    expect(env.getSunState().apparentElevationDeg).toBeLessThan(-40);
  });
});

describe("clear-sky night chromaticity", () => {
  it("is finite when the sun is far below the horizon", () => {
    const r = PUERTO_PLATA_CALM_SUNNY;
    const l = clearSkyLighting(-40, {
      aod550: r.sky.aod550, angstromAlpha: r.sky.angstromAlpha,
      aerosolSingleScatteringAlbedo: r.sky.aerosolSingleScatteringAlbedo,
      ozoneDobson: r.sky.ozoneDobson, pressureHpa: r.atmosphere.pressurePa / 100, groundAlbedo: r.sky.groundAlbedo,
    });
    expect(l.skyColourLinear.every(Number.isFinite)).toBe(true);
  });
});

describe("sky reflection recapture debounce", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("recaptures once after a change settles, and not at all during a drag (trailing debounce)", () => {
    vi.stubGlobal("document", {});
    const targets: { texture: THREE.Texture; dispose: () => void }[] = [];
    vi.spyOn(THREE.PMREMGenerator.prototype, "fromScene").mockImplementation(() => {
      const t = { texture: new THREE.Texture(), dispose: vi.fn() };
      targets.push(t);
      return t as unknown as THREE.WebGLCubeRenderTarget;
    });
    const { env, frame } = setup();
    const internals = env as unknown as {
      seaEnvBuilt: boolean; skyEnvironment: unknown; releaseSky: THREE.ShaderMaterial | null;
      updateSeaEnvironment(): void; skyEnvironmentKey(): string; seaEnvKey: string;
    };
    // Pretend the deferred first capture has happened.
    const { SkyEnvironment } = requireSky();
    const skyEnv = new SkyEnvironment(fakeRenderer());
    internals.skyEnvironment = skyEnv;
    internals.seaEnvBuilt = true;
    internals.seaEnvKey = internals.skyEnvironmentKey();
    const base = skyEnv.captures;

    // One change: nothing immediately, one capture after 250 ms of quiet.
    env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 10, minute: 0 });
    for (let i = 0; i < 10; i++) frame(1 / 60, true); // ~167 ms
    expect(skyEnv.captures - base).toBe(0);
    for (let i = 0; i < 10; i++) frame(1 / 60, true);
    expect(skyEnv.captures - base).toBe(1);
    for (let i = 0; i < 60; i++) frame(1 / 60, true);
    expect(skyEnv.captures - base).toBe(1);

    // Drag: a new value every frame for 2 s (120 frames). Without debounce that is 120 captures.
    const before = skyEnv.captures;
    for (let i = 0; i < 120; i++) {
      env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 10, minute: 1 + Math.floor(i / 4) , });
      // vary by minute steps plus hour fraction through seconds is not available; change hour too
      env.setTimeOfDay({ year: 2026, month: 6, day: 21, hour: 8 + Math.floor(i / 10), minute: i % 60 });
      frame(1 / 60, true);
    }
    const during = skyEnv.captures - before;
    // F28-2: a true trailing debounce captures nothing while the value keeps changing.
    expect(during).toBe(0);
    for (let i = 0; i < 30; i++) frame(1 / 60, true);
    const after = skyEnv.captures - before;
    expect(after).toBeLessThanOrEqual(during + 1);
    for (let i = 0; i < 60; i++) frame(1 / 60, true);
    expect(skyEnv.captures - before).toBe(after);
  });
});

function requireSky(): { SkyEnvironment: new (r: THREE.WebGLRenderer) => { captures: number } } {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return skyModule;
}
import * as skyModule from "../../src/render/environment/skyEnvironment";
