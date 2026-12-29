import { describe, expect, it } from "vitest";
import { EnvironmentModel } from "../../src/environment/environment";
import { configForPreset } from "../../src/environment/presetsUi";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";
import { particleCount, PRESET_MAX_RAIN_MM_H, QUALITY_BUDGETS } from "../../src/environment/quality";
import { localTimeToUtc, solarPosition } from "../../src/environment/solar";
import { EnvironmentRenderer } from "../../src/render/environment/environmentRenderer";
import * as THREE from "three";

const location = ENVIRONMENT_LOCATIONS["puerto-plata"];
const pos = { x: 0, y: 0, z: -10 };

function directionDeg(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  const dot = (a.x * b.x + a.y * b.y + a.z * b.z) /
    (Math.hypot(a.x, a.y, a.z) * Math.hypot(b.x, b.y, b.z));
  return Math.acos(Math.min(1, Math.max(-1, dot))) * 180 / Math.PI;
}

function elevationDeg(dir: { x: number; y: number; z: number }): number {
  return Math.asin(Math.min(1, Math.max(-1, dir.y / Math.hypot(dir.x, dir.y, dir.z)))) * 180 / Math.PI;
}

function stubRenderer(): THREE.WebGLRenderer {
  return {
    shadowMap: { enabled: false },
    setPixelRatio() {},
    getDrawingBufferSize(target: THREE.Vector2) {
      return target.set(16, 16);
    },
    setRenderTarget() {},
    render() {},
  } as unknown as THREE.WebGLRenderer;
}

describe("weather apply and reset", () => {
  it("F5-18: reset snaps a running transition to its target", () => {
    const trades = configForPreset("puerto-plata-trades", location);
    const calm = configForPreset("calm", location);
    const model = new EnvironmentModel(trades, undefined, 4);
    model.sample(0.001, pos);
    model.setConfig(calm, { transitionS: 3 });
    model.sample(0.8, pos);
    expect(model.state.config.id).toBe("puerto-plata-trades");
    model.reset(4);
    expect(model.state.config.id).toBe("calm");
    expect(model.state.config.wind.speed10Mps).toBe(0);
    expect(model.appliedConfig.id).toBe("calm");
    expect(model.state.wetness).toBe(0);
    const after = model.sample(0.001, pos);
    expect(Math.hypot(after.windNed.x, after.windNed.y)).toBeLessThan(0.05);
  });

  it("F5-21: particle count keeps rising past 8 mm/h up to the preset maximum", () => {
    const atEight = particleCount("medium", 8, 0);
    const atMax = particleCount("medium", PRESET_MAX_RAIN_MM_H, 0);
    expect(atEight).toBeLessThan(QUALITY_BUDGETS.medium.rainParticles);
    expect(atMax).toBe(QUALITY_BUDGETS.medium.rainParticles);
    expect(particleCount("medium", 20, 0)).toBe(QUALITY_BUDGETS.medium.rainParticles);
  });

  it("F5-20: sun direction slerps on the smoothstep ramp and the clock snaps", () => {
    const scene = new THREE.Scene();
    const renderer = new EnvironmentRenderer({ scene, renderer: stubRenderer() });
    renderer.attachWorld({ getRoot: () => new THREE.Group() } as never, location, "America/Santo_Domingo");
    renderer.setClock("2026-07-15", 12);
    const model = new EnvironmentModel(configForPreset("puerto-plata-trades", location), undefined, 1);
    const camera = new THREE.PerspectiveCamera();
    renderer.update(camera, 0, model, false, { x: 0, y: 0, z: 0 });
    const start = renderer.sunDirection();
    renderer.setClock("2026-07-15", 15, { transitionS: 3 });
    let previous = start;
    let maxStep = 0;
    for (let i = 1; i <= 180; i++) {
      const t = i / 60;
      renderer.update(camera, t, model, false, { x: 0, y: 0, z: 0 });
      const current = renderer.sunDirection();
      const dot = (previous.x * current.x + previous.y * current.y + previous.z * current.z) /
        (Math.hypot(previous.x, previous.y, previous.z) * Math.hypot(current.x, current.y, current.z));
      const deg = Math.acos(Math.min(1, Math.max(-1, dot))) * 180 / Math.PI;
      maxStep = Math.max(maxStep, deg);
      previous = current;
    }
    const endUtc = localTimeToUtc("2026-07-15", 15, "America/Santo_Domingo");
    const end = solarPosition(location, endUtc);
    const endDir = { x: end.directionNed.y, y: -end.directionNed.z, z: -end.directionNed.x };
    const current = renderer.sunDirection();
    const endDot = (current.x * endDir.x + current.y * endDir.y + current.z * endDir.z) /
      (Math.hypot(current.x, current.y, current.z) * Math.hypot(endDir.x, endDir.y, endDir.z));
    expect(maxStep).toBeLessThanOrEqual(1);
    expect(endDot).toBeGreaterThan(0.999);
  });

  it("ENV-U05: slerped sun steps stay within 1° and elevation stays in range", () => {
    const scene = new THREE.Scene();
    const renderer = new EnvironmentRenderer({ scene, renderer: stubRenderer() });
    renderer.attachWorld({ getRoot: () => new THREE.Group() } as never, location, "America/Santo_Domingo");
    renderer.setClock("2026-07-15", 12);
    const model = new EnvironmentModel(configForPreset("puerto-plata-trades", location), undefined, 1);
    const camera = new THREE.PerspectiveCamera();
    renderer.update(camera, 0, model, false, { x: 0, y: 0, z: 0 });
    const start = renderer.sunDirection();
    const startElev = elevationDeg(start);
    renderer.setClock("2026-07-15", 15, { transitionS: 3 });
    const endUtc = localTimeToUtc("2026-07-15", 15, "America/Santo_Domingo");
    const end = solarPosition(location, endUtc);
    const endDir = { x: end.directionNed.y, y: -end.directionNed.z, z: -end.directionNed.x };
    const endElev = elevationDeg(endDir);
    const minElev = Math.min(startElev, endElev);
    const maxElev = Math.max(startElev, endElev) + 10;
    let previous = start;
    let maxStep = 0;
    for (let i = 1; i <= 180; i++) {
      renderer.update(camera, i / 60, model, false, { x: 0, y: 0, z: 0 });
      const current = renderer.sunDirection();
      maxStep = Math.max(maxStep, directionDeg(previous, current));
      const elev = elevationDeg(current);
      expect(elev).toBeGreaterThanOrEqual(minElev - 1e-6);
      expect(elev).toBeLessThanOrEqual(maxElev + 1e-6);
      previous = current;
    }
    expect(maxStep).toBeLessThanOrEqual(1);
  });

  it.each([
    ["puerto-plata", "America/Santo_Domingo", "2026-07-15", 7, 17.5],
    ["puerto-plata", "America/Santo_Domingo", "2026-07-15", 12, 19.5],
    ["puerto-plata", "America/Santo_Domingo", "2026-07-15", 12, 22],
    ["montreal", "America/Toronto", "2026-06-21", 6, 19],
  ] as const)("F5-23: %s %s %s %s→%s swaps the sun only on a dark frame", (id, timeZone, date, fromHour, toHour) => {
    const place = ENVIRONMENT_LOCATIONS[id];
    const scene = new THREE.Scene();
    const renderer = new EnvironmentRenderer({ scene, renderer: stubRenderer() });
    renderer.attachWorld({ getRoot: () => new THREE.Group() } as never, place, timeZone);
    renderer.setClock(date, fromHour);
    const model = new EnvironmentModel(configForPreset(id === "montreal" ? "montreal-winter-snow" : "puerto-plata-trades", place), undefined, 1);
    const camera = new THREE.PerspectiveCamera();
    const wind = { x: 0, y: 0, z: 0 };
    renderer.update(camera, 0, model, false, wind);
    const startDir = renderer.sunDirection();
    renderer.setClock(date, toHour, { transitionS: 3 });
    const samples: { dir: { x: number; y: number; z: number }; intensity: number; shadow: THREE.Vector3 }[] = [];
    for (let i = 1; i <= 180; i++) {
      renderer.update(camera, i / 60, model, false, wind);
      renderer.sun.updateMatrixWorld(true);
      renderer.sun.shadow.updateMatrices(renderer.sun);
      const shadow = new THREE.Vector3();
      renderer.sun.shadow.camera.getWorldDirection(shadow);
      samples.push({ dir: renderer.sunDirection(), intensity: renderer.sun.intensity, shadow });
    }
    const target = samples[samples.length - 1]!.intensity;
    const limit = 0.02 * Math.max(target, 1e-6);
    let previous = startDir;
    let previousShadow = samples[0]!.shadow.clone();
    let swapped = false;
    for (const sample of samples) {
      const moved = directionDeg(previous, sample.dir) > 1e-4;
      if (moved) {
        expect(swapped).toBe(false);
        expect(sample.intensity).toBeLessThanOrEqual(limit);
        expect(sample.shadow.distanceTo(previousShadow)).toBeGreaterThan(1e-4);
        swapped = true;
      } else if (sample.intensity > limit) {
        expect(directionDeg(previous, sample.dir)).toBeLessThanOrEqual(1e-4);
      }
      previous = sample.dir;
      previousShadow = sample.shadow.clone();
    }
    expect(swapped).toBe(true);
  });

  it("F5-21: precipitation particles reach zero within 1.5 s of a stop", async () => {
    const scene = new THREE.Scene();
    const renderer = new EnvironmentRenderer({ scene, renderer: stubRenderer() });
    const camera = new THREE.PerspectiveCamera();
    const rain = configForPreset("rain", ENVIRONMENT_LOCATIONS["test-field"]);
    const calm = configForPreset("calm", ENVIRONMENT_LOCATIONS["test-field"]);
    const model = new EnvironmentModel(rain, undefined, 2);
    const wind = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < 40 && renderer.debugHook(model, false, wind, 1.225).particleCount === 0; i++) {
      renderer.update(camera, 0, model, false, wind);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    renderer.update(camera, 0, model, false, wind);
    expect(renderer.debugHook(model, false, wind, 1.225).particleCount).toBeGreaterThan(0);
    model.setConfig(calm, { transitionS: 3 });
    renderer.update(camera, 0.2, model, false, wind);
    renderer.update(camera, 1.5, model, false, wind);
    expect(renderer.debugHook(model, false, wind, 1.225).particleCount).toBe(0);
    expect(model.state.wetness).toBeGreaterThan(0);
  });
});
