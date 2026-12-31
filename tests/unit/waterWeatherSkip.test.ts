import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { EnvironmentRenderer } from "../../src/render/environment/environmentRenderer";
import { EnvironmentModel } from "../../src/environment/environment";
import { configForPreset } from "../../src/environment/presetsUi";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";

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

describe("water weather skip", () => {
  it("leaves the tagged water material untouched under snow and rain", () => {
    const scene = new THREE.Scene();
    const env = new EnvironmentRenderer({ scene, renderer: stubRenderer() });
    const waterMaterial = new THREE.MeshStandardMaterial({
      color: 0x2f6f8f,
      roughness: 0.18,
      metalness: 0.04,
      name: "water",
    });
    const terrainMaterial = new THREE.MeshStandardMaterial({ color: 0x6d7f58, roughness: 0.95, name: "terrain" });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), waterMaterial);
    water.name = "water-cabarete";
    water.userData.surface = "water";
    const terrain = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), terrainMaterial);
    terrain.name = "terrain-cabarete";
    terrain.userData.surface = "terrain";
    const root = new THREE.Group();
    root.add(water, terrain);

    const waterCompile = waterMaterial.onBeforeCompile;
    const waterColor = waterMaterial.color.getHex();
    const waterRoughness = waterMaterial.roughness;
    env.registerMaterials(root);

    const model = new EnvironmentModel();
    for (const preset of ["rain", "snow"] as const) {
      model.setConfig(configForPreset(preset, ENVIRONMENT_LOCATIONS["test-field"]));
      env.applyVisual(model.state.config, preset === "rain" ? 0.8 : 0.1, preset === "snow" ? 0.05 : 0);
      expect(waterMaterial.onBeforeCompile).toBe(waterCompile);
      expect(waterMaterial.color.getHex()).toBe(waterColor);
      expect(waterMaterial.roughness).toBe(waterRoughness);
      expect(waterMaterial.userData.environmentSkipWeather).toBe(true);
      expect(waterMaterial.userData.surface).toBe("water");
    }
    expect(terrainMaterial.onBeforeCompile).not.toBe(waterCompile);
    expect(terrainMaterial.userData.environmentSkipWeather).not.toBe(true);
  });
});
