import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { daysInMonth, normalizeTimeOfDay } from "../../src/environment/timeOfDay";
import { directSunBelowHorizonFactor, lowSunSkyRadianceScale, twilightSkyScale } from "../../src/environment/clearSky";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";
import { PUERTO_PLATA_CALM_SUNNY } from "../../src/environment/releasePreset";
import { EnvironmentRenderer } from "../../src/render/environment/environmentRenderer";
import { EnvironmentModel } from "../../src/environment/environment";
import { createReleaseSkyMaterial } from "../../src/render/environment/releaseSky";
import { SkyEnvironment } from "../../src/render/environment/skyEnvironment";

const PP = ENVIRONMENT_LOCATIONS["puerto-plata"]!;

function fakeRenderer(): THREE.WebGLRenderer {
  return {
    toneMapping: THREE.NoToneMapping, toneMappingExposure: 1, outputColorSpace: THREE.SRGBColorSpace,
    getRenderTarget: () => null, setRenderTarget: () => {}, shadowMap: { enabled: true },
    setPixelRatio() {}, getDrawingBufferSize(t: THREE.Vector2) { return t.set(16, 16); }, render() {},
  } as unknown as THREE.WebGLRenderer;
}

function setup() {
  const env = new EnvironmentRenderer({ scene: new THREE.Scene(), renderer: fakeRenderer() });
  env.attachWorld({ getRoot: () => new THREE.Group() } as never, PP, "America/Santo_Domingo");
  env.applyReleaseLook(PUERTO_PLATA_CALM_SUNNY);
  env.setClock("2026-01-15", 9);
  let clock = 0;
  (env as unknown as { nowMs: () => number }).nowMs = () => clock;
  const model = new EnvironmentModel();
  const camera = new THREE.PerspectiveCamera();
  let sim = 0;
  const frame = (dt = 1 / 60, paused = true) => {
    clock += dt * 1000;
    if (!paused) sim += dt;
    env.update(camera, sim, model, paused, { x: 0, y: 0, z: 0 });
  };
  for (let i = 0; i < 5; i++) frame();
  return { env, frame };
}

function skyUniforms(env: EnvironmentRenderer): Record<string, THREE.IUniform> {
  return (env as unknown as { releaseSky: THREE.ShaderMaterial }).releaseSky.uniforms;
}

describe("F28-4: invalid calendar dates and field types", () => {
  it("rejects impossible dates, including non-leap 29 February", () => {
    for (const [year, month, day] of [[2026, 2, 30], [2026, 2, 29], [2025, 2, 29], [2100, 2, 29], [2026, 4, 31], [2026, 6, 31], [2026, 9, 31], [2026, 11, 31]] as const) {
      expect(() => normalizeTimeOfDay({ year, month, day, hour: 9, minute: 0 }), year + "-" + month + "-" + day).toThrow(RangeError);
    }
  });

  it("accepts leap days in leap years (including 2000, not 1900)", () => {
    for (const year of [2024, 2028, 2000]) {
      expect(normalizeTimeOfDay({ year, month: 2, day: 29, hour: 9, minute: 0 }).day).toBe(29);
    }
    expect(daysInMonth(1900, 2)).toBe(28);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(() => normalizeTimeOfDay({ year: 1900, month: 2, day: 29, hour: 9, minute: 0 })).toThrow(RangeError);
    expect(normalizeTimeOfDay({ year: 2026, month: 4, day: 30, hour: 23, minute: 59 }).day).toBe(30);
  });

  it("rejects numeric strings and fractional fields", () => {
    expect(() => normalizeTimeOfDay({ year: 2026, month: 1, day: 15, hour: "9" as unknown as number, minute: 0 })).toThrow(RangeError);
    expect(() => normalizeTimeOfDay({ year: 2026, month: 1, day: 15, hour: 9.5, minute: 0 })).toThrow(RangeError);
    expect(() => normalizeTimeOfDay({ year: 2026, month: 1, day: 15, hour: -0.5, minute: 0 })).toThrow(RangeError);
    expect(() => normalizeTimeOfDay({ year: 2026, month: 1, day: 15.5, hour: 9, minute: 0 })).toThrow(RangeError);
  });

  it("leaves time, sun and listeners unchanged when setTimeOfDay rejects", () => {
    const { env, frame } = setup();
    const before = env.getTimeOfDay();
    const sunBefore = env.getSunState().geometricElevationDeg;
    let events = 0;
    env.onTimeOfDayChanged(() => { events++; });
    for (const bad of [
      { year: 2026, month: 2, day: 30, hour: 9, minute: 0 },
      { year: 2026, month: 2, day: 29, hour: 9, minute: 0 },
      { year: 1000000000, month: 1, day: 1, hour: 9, minute: 0 },
      { year: 2026, month: 1, day: 15, hour: "9" as unknown as number, minute: 0 },
    ]) {
      expect(() => env.setTimeOfDay(bad)).toThrow(RangeError);
      frame();
      expect(env.getTimeOfDay()).toEqual(before);
      expect(env.getSunState().geometricElevationDeg).toBe(sunBefore);
    }
    expect(events).toBe(0);
  });
});

describe("F28-2: sky reflection recapture is a trailing debounce", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("captures nothing during a 1 s drag of 30 calls, then once after 250 ms of quiet", () => {
    vi.stubGlobal("document", {});
    vi.spyOn(THREE.PMREMGenerator.prototype, "fromScene").mockImplementation(() => (
      { texture: new THREE.Texture(), dispose: vi.fn() } as unknown as THREE.WebGLCubeRenderTarget
    ));
    const { env, frame } = setup();
    const internals = env as unknown as {
      seaEnvBuilt: boolean; skyEnvironment: SkyEnvironment; updateSeaEnvironment(): void; skyEnvironmentKey(): string; seaEnvKey: string;
    };
    internals.skyEnvironment = new SkyEnvironment(fakeRenderer());
    internals.seaEnvBuilt = true;
    internals.seaEnvKey = internals.skyEnvironmentKey();
    const skyEnv = internals.skyEnvironment;
    // Settle at 09:00 first, then make one change and let it capture, so a previous capture exists.
    env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 10, minute: 0 });
    for (let i = 0; i < 30; i++) frame();
    const base = skyEnv.captures;
    // 30 calls over 1 s, one 33.3 ms frame after each.
    for (let i = 0; i < 30; i++) {
      env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 11, minute: i });
      frame(1 / 30);
    }
    expect(skyEnv.captures - base).toBe(0);
    for (let i = 0; i < 6; i++) frame(1 / 60); // 100 ms quiet
    expect(skyEnv.captures - base).toBe(0);
    for (let i = 0; i < 12; i++) frame(1 / 60); // past 250 ms quiet
    expect(skyEnv.captures - base).toBe(1);
    for (let i = 0; i < 60; i++) frame(1 / 60);
    expect(skyEnv.captures - base).toBe(1);
    // A later single change still waits for the quiet period instead of capturing on the next frame.
    env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 14, minute: 0 });
    frame();
    expect(skyEnv.captures - base).toBe(1);
  });
});

describe("F28-3: sun disc visibility", () => {
  it("is 1 above the horizon, fades to 0 at geometric -0.833 deg and stays 0 below", () => {
    expect(directSunBelowHorizonFactor(0)).toBe(1);
    expect(directSunBelowHorizonFactor(-0.4)).toBeGreaterThan(0);
    expect(directSunBelowHorizonFactor(-0.4)).toBeLessThan(1);
    for (const e of [-0.833, -0.834, -0.9, -1, -1.5, -5]) expect(directSunBelowHorizonFactor(e)).toBe(0);
  });

  it("drives the sky shader disc uniform from the geometric elevation", () => {
    const mat = createReleaseSkyMaterial();
    expect(mat.fragmentShader).toContain("disc * uSunDiscVisibility");
    expect(mat.uniforms.uSunDiscVisibility!.value).toBe(1);
    const { env, frame } = setup();
    env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 18, minute: 30 });
    frame();
    expect(env.getSunState().geometricElevationDeg).toBeLessThan(-0.833);
    expect(skyUniforms(env).uSunDiscVisibility!.value).toBe(0);
    env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 18, minute: 20 });
    frame();
    expect(skyUniforms(env).uSunDiscVisibility!.value).toBe(1);
  });
});

// ---- F28-1: CPU replica of the release sky shader (releaseSky.ts ATMO_GLSL) and Khronos PBR Neutral ----
type V = [number, number, number];
const RE = 6360000, RA = 6460000;
const BETA_R: V = [5.802e-6, 13.558e-6, 33.1e-6];
const BETA_M_S: V = [3.996e-6, 3.996e-6, 3.996e-6];
const BETA_M_E: V = [BETA_M_S[0] / 0.97, BETA_M_S[1] / 0.97, BETA_M_S[2] / 0.97];
const BETA_O: V = [0.650e-6, 1.881e-6, 0.085e-6];
const AERO = PUERTO_PLATA_CALM_SUNNY.sky.aod550 / 0.08;
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V) => Math.sqrt(dot(a, a));
const unit = (a: V): V => { const l = len(a); return [a[0] / l, a[1] / l, a[2] / l]; };
function raySphere(o: V, d: V, r: number): [number, number] {
  const b = dot(o, d), c = dot(o, o) - r * r, disc = b * b - c;
  if (disc < 0) return [1, -1];
  const s = Math.sqrt(disc);
  return [-b - s, -b + s];
}
function transmittanceToSun(p: V, s: V): V {
  const a = raySphere(p, s, RA), g = raySphere(p, s, RE);
  if (g[1] >= g[0] && g[0] > 0 && dot(p, s) < 0) return [0, 0, 0];
  const L = a[1];
  let odR = 0, odM = 0, odO = 0;
  const dl = L / 8;
  for (let i = 0; i < 8; i++) {
    const q: V = [p[0] + s[0] * (i + 0.5) * dl, p[1] + s[1] * (i + 0.5) * dl, p[2] + s[2] * (i + 0.5) * dl];
    const h = len(q) - RE;
    odR += Math.exp(-h / 8000); odM += Math.exp(-h / 1200); odO += Math.max(0, 1 - Math.abs(h - 25000) / 15000);
  }
  return [0, 1, 2].map((k) => Math.exp(-(BETA_R[k]! * odR * dl + BETA_M_E[k]! * AERO * odM * dl + BETA_O[k]! * odO * dl))) as V;
}
function skyRadiance(d0: V, sun: V, msScale: number, radianceScale: number): V {
  const d: V = unit([d0[0], Math.max(d0[1], -0.02), d0[2]]);
  const o: V = [0, RE + 12, 0];
  const a = raySphere(o, d, RA);
  let L = a[1];
  const g = raySphere(o, d, RE);
  if (g[1] >= g[0] && g[0] > 0) L = Math.min(L, g[0]);
  const dl = L / 12;
  const cosT = dot(d, sun);
  const pr = 3 / (16 * Math.PI) * (1 + cosT * cosT);
  const gg = 0.76;
  const pm = (1 - gg * gg) / (4 * Math.PI * Math.pow(1 + gg * gg - 2 * gg * cosT, 1.5));
  const sumR: V = [0, 0, 0], sumM: V = [0, 0, 0], ms: V = [0, 0, 0];
  let T: V = [1, 1, 1];
  for (let i = 0; i < 12; i++) {
    const p: V = [o[0] + d[0] * (i + 0.5) * dl, o[1] + d[1] * (i + 0.5) * dl, o[2] + d[2] * (i + 0.5) * dl];
    const h = Math.max(0, len(p) - RE);
    const dR = Math.exp(-h / 8000), dM = Math.exp(-h / 1200), dO = Math.max(0, 1 - Math.abs(h - 25000) / 15000);
    const ext: V = [0, 1, 2].map((k) => BETA_R[k]! * dR + BETA_M_E[k]! * AERO * dM + BETA_O[k]! * dO) as V;
    const stepT = ext.map((e) => Math.exp(-e * dl)) as V;
    const Ts = transmittanceToSun(p, sun);
    const integ = [0, 1, 2].map((k) => T[k]! * (1 - stepT[k]!) / Math.max(ext[k]!, 1e-12)) as V;
    const pn = unit(p);
    const sunUp = Math.max(0, dot(pn, sun));
    for (let k = 0; k < 3; k++) {
      sumR[k]! += integ[k]! * Ts[k]! * BETA_R[k]! * dR;
      sumM[k]! += integ[k]! * Ts[k]! * BETA_M_S[k]! * AERO * dM;
      ms[k]! += integ[k]! * (BETA_R[k]! * dR + BETA_M_S[k]! * AERO * dM) * (0.08 * msScale + 0.25 * sunUp);
    }
    T = T.map((t, k) => t * stepT[k]!) as V;
  }
  let raw = [0, 1, 2].map((k) => 128000 * (sumR[k]! * pr + sumM[k]! * pm + ms[k]! / (4 * Math.PI)) * radianceScale) as V;
  if (radianceScale < 1) {
    const smooth = (x: number, y: number, v: number) => { const t = Math.min(1, Math.max(0, (v - x) / (y - x))); return t * t * (3 - 2 * t); };
    const low = 1 - smooth(0.25, 1, radianceScale);
    const upper = smooth(0.02, 0.32, d[1]);
    const lum = 0.2126 * raw[0] + 0.7152 * raw[1] + 0.0722 * raw[2];
    const blue = [0.45, 0.96, 2.02].map((c) => c * lum);
    raw = raw.map((c, k) => c + (blue[k]! - c) * 0.72 * low * upper) as V;
    const hx = d[0] + 1e-6, hz = d[2] + 1e-6, sx = sun[0] + 1e-6, sz = sun[2] + 1e-6;
    const toward = Math.max(0, (hx * sx + hz * sz) / (Math.hypot(hx, hz) * Math.hypot(sx, sz)));
    raw = raw.map((c) => c * (1 - low * (0.42 - 0.17 * toward * toward))) as V;
    const l2 = 0.2126 * raw[0] + 0.7152 * raw[1] + 0.0722 * raw[2];
    raw = raw.map((c) => Math.max(0, l2 + (c - l2) * (1 + 0.35 * low))) as V;
  }
  return raw;
}
function neutral(c: V): V {
  const startCompression = 0.8 - 0.04, desaturation = 0.15;
  const x = Math.min(...c);
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  let col = c.map((v) => v - offset) as V;
  const peak = Math.max(...col);
  if (peak < startCompression) return col;
  const dd = 1 - startCompression;
  const newPeak = 1 - dd * dd / (peak + dd - startCompression);
  col = col.map((v) => v * newPeak / peak) as V;
  const g = 1 - 1 / (desaturation * (peak - newPeak) + 1);
  return col.map((v) => v * (1 - g) + newPeak * g) as V;
}
function srgb8(x: number): number {
  x = Math.min(1, Math.max(0, x));
  return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
}
function display(L: V, exposure: number): V {
  return neutral(L.map((v) => v * exposure) as V).map(srgb8) as V;
}
const D = Math.PI / 180;
function dir(elevDeg: number, azDeg: number): V {
  return [Math.cos(elevDeg * D) * Math.sin(azDeg * D), Math.sin(elevDeg * D), -Math.cos(elevDeg * D) * Math.cos(azDeg * D)];
}

/** Near-white fraction of the sky dome (elevation 2-80 deg, all azimuths): every sRGB channel > 225, QA's metric. */
function domeStats(month: number, day: number, hour: number, minute: number, fixedScale?: number) {
  const { env, frame } = setup();
  env.setTimeOfDay({ year: 2026, month, day, hour, minute });
  frame();
  const s = env.getSunState();
  const u = skyUniforms(env);
  const exposure = (env as unknown as { renderer: THREE.WebGLRenderer }).renderer.toneMappingExposure;
  const scale = fixedScale ?? (u.uSkyRadianceScale!.value as number);
  const sun = dir(s.apparentElevationDeg, s.azimuthDeg);
  const ms = twilightSkyScale(s.geometricElevationDeg);
  let nearWhite = 0, n = 0;
  for (let e = 2; e <= 80; e += 2) for (let az = 0; az < 360; az += 5) {
    const c = display(skyRadiance(dir(e, az), sun, ms, scale), exposure);
    n++;
    if (c[0] > 225 && c[1] > 225 && c[2] > 225) nearWhite++;
  }
  const zenith = display(skyRadiance([0, 1, 0], sun, ms, scale), exposure);
  return { nearWhitePct: 100 * nearWhite / n, zenith, scale, ev: s.ev100, direct: s.directSunLux, sky: s.skyDiffuseLux };
}

describe("F28-1: sunset sky is not clipped to near-white", () => {
  it("keeps the 09:00 default unchanged (scale exactly 1, EV 14, 73751 lx direct, 13746 lx sky)", () => {
    expect(lowSunSkyRadianceScale(14)).toBe(1);
    const r = domeStats(1, 15, 9, 0);
    expect(r.scale).toBe(1);
    expect(r.ev).toBeCloseTo(14.0, 3);
    expect(r.direct).toBeCloseTo(73751.3, 0);
    expect(r.sky).toBeCloseTo(13745.97, 0);
    expect(r.nearWhitePct).toBe(0);
  });

  it("shows the whiteout without the low-sun scale (the F28-1 regression)", () => {
    expect(domeStats(1, 15, 18, 20, 1).nearWhitePct).toBeGreaterThan(40);
    expect(domeStats(1, 15, 18, 30, 1).nearWhitePct).toBeGreaterThan(40);
  });

  it("keeps the sky dome mostly unclipped from 17:30 through dusk, sunrise and the June sunset", () => {
    const times: [number, number, number, number][] = [
      [1, 15, 17, 30], [1, 15, 18, 0], [1, 15, 18, 10], [1, 15, 18, 20], [1, 15, 18, 24], [1, 15, 18, 30], [1, 15, 18, 40],
      [1, 15, 7, 0], [1, 15, 7, 10], [1, 15, 7, 20], [1, 15, 7, 30], [1, 15, 7, 35], [1, 15, 7, 40],
      [6, 21, 19, 0], [6, 21, 19, 10], [6, 21, 19, 20], [6, 21, 19, 25], [6, 21, 19, 30], [6, 21, 19, 40],
    ];
    for (const [mo, d, h, m] of times) {
      const r = domeStats(mo, d, h, m);
      const label = mo + "-" + d + " " + h + ":" + m + " near-white " + r.nearWhitePct.toFixed(1) + "% zenith " + r.zenith;
      expect(r.nearWhitePct, label).toBeLessThan(8);
      // Upper sky stays blue: blue channel clearly above red at the zenith.
      expect(r.zenith[2] - r.zenith[0], label).toBeGreaterThan(20);
    }
  });
});

