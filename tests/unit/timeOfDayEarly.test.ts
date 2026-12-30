import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { EnvironmentRenderer } from "../../src/render/environment/environmentRenderer";
import { EnvironmentModel } from "../../src/environment/environment";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";
import { PUERTO_PLATA_CALM_SUNNY } from "../../src/environment/releasePreset";

function fakeRenderer(): THREE.WebGLRenderer {
  return {
    toneMapping: THREE.NoToneMapping, toneMappingExposure: 1, outputColorSpace: THREE.SRGBColorSpace,
    getRenderTarget: () => null, setRenderTarget: () => {}, shadowMap: { enabled: true },
    setPixelRatio() {}, getDrawingBufferSize(t: THREE.Vector2) { return t.set(16, 16); }, render() {},
  } as unknown as THREE.WebGLRenderer;
}

describe("setTimeOfDay before the world and release look exist (boot from clock)", () => {
  it("is kept through attachWorld, the preset setClock of the same boot, and applyReleaseLook", () => {
    const env = new EnvironmentRenderer({ scene: new THREE.Scene(), renderer: fakeRenderer() });
    // #21 applies the session clock during boot.
    env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 18, minute: 30 });
    env.attachWorld({ getRoot: () => new THREE.Group() } as never, ENVIRONMENT_LOCATIONS["puerto-plata"]!, "America/Santo_Domingo");
    env.applyReleaseLook(PUERTO_PLATA_CALM_SUNNY);
    const model = new EnvironmentModel();
    const cam = new THREE.PerspectiveCamera();
    for (let i = 0; i < 3; i++) env.update(cam, i / 60, model, true, { x: 0, y: 0, z: 0 });
    expect(env.getTimeOfDay()).toEqual({ year: 2026, month: 1, day: 15, hour: 18, minute: 30 });
    expect(env.getSunState().geometricElevationDeg).toBeCloseTo(-2.054, 1);
  });

  it("a later setClock (respawn on this branch) does replace it, which is why the first capture read 09:00", () => {
    const env = new EnvironmentRenderer({ scene: new THREE.Scene(), renderer: fakeRenderer() });
    env.attachWorld({ getRoot: () => new THREE.Group() } as never, ENVIRONMENT_LOCATIONS["puerto-plata"]!, "America/Santo_Domingo");
    env.applyReleaseLook(PUERTO_PLATA_CALM_SUNNY);
    env.setTimeOfDay({ year: 2026, month: 1, day: 15, hour: 6, minute: 30 });
    env.setClock("2026-01-15", 9); // app respawn(): environmentRenderer.setClock(weather.localDate, weather.localHour)
    const model = new EnvironmentModel();
    env.update(new THREE.PerspectiveCamera(), 0, model, true, { x: 0, y: 0, z: 0 });
    expect(env.getSunState().geometricElevationDeg).toBeCloseTo(20.051, 1);
  });
});
