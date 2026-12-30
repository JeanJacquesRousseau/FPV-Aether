import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { ENVIRONMENT_LOCATIONS } from "../../src/environment/maps";
import { EnvironmentModel } from "../../src/environment/environment";
import { PUERTO_PLATA_CALM_SUNNY } from "../../src/environment/releasePreset";
import { EnvironmentRenderer } from "../../src/render/environment/environmentRenderer";
import type { World } from "../../src/world/types";

function stubRenderer(): THREE.WebGLRenderer {
  return {
    shadowMap: { enabled: true },
    toneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1,
    setPixelRatio() {},
    getDrawingBufferSize(target: THREE.Vector2) { return target.set(16, 16); },
    setRenderTarget() {},
    getRenderTarget: () => null,
    render() {},
  } as unknown as THREE.WebGLRenderer;
}

function waterWorld(id: string): World {
  const root = new THREE.Group();
  const geometry = new THREE.PlaneGeometry(20, 20);
  const material = new THREE.MeshStandardMaterial({ color: 0x1a5f86 });
  material.name = "water";
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = id === "puerto-plata" ? "malecon-open-sea" : "water-test";
  mesh.userData.surface = "water";
  root.add(mesh);
  return { id, kind: "geodata", getRoot: () => root } as unknown as World;
}

function skirtMaterial(scene: THREE.Scene): THREE.MeshStandardMaterial {
  const skirt = scene.getObjectByName("release-sea-horizon") as THREE.Mesh;
  expect(skirt).toBeTruthy();
  return skirt.material as THREE.MeshStandardMaterial;
}

function mixOf(material: THREE.Material): number {
  const uniforms = material.userData.calmSeaUniforms as { uSeaEnvMix?: { value: number } } | undefined;
  return uniforms?.uSeaEnvMix?.value ?? Number.NaN;
}

describe("horizon skirt env map after a world switch (F23-7)", () => {
  it("reapplies the env map and mix to the skirt after leaving Puerto Plata and coming back", () => {
    const scene = new THREE.Scene();
    const env = new EnvironmentRenderer({ scene, renderer: stubRenderer() });
    const model = new EnvironmentModel();
    const camera = new THREE.PerspectiveCamera();
    const wind = { x: 0, y: 0, z: 0 };

    let current: World | null = null;
    const attach = (id: "puerto-plata" | "cabarete") => {
      const location = ENVIRONMENT_LOCATIONS[id]!;
      current = waterWorld(id);
      env.attachWorld(current, location, location.timeZone);
      env.applyReleaseLook(PUERTO_PLATA_CALM_SUNNY);
      env.update(camera, 0, model, false, wind);
    };

    const showReflection = () => {
      const internals = env as unknown as {
        seaEnvBuilt: boolean;
        seaEnvMap: THREE.Texture | null;
        seaEnvMix: number;
        applySeaEnvironment(): void;
      };
      const map = new THREE.Texture();
      internals.seaEnvBuilt = true;
      internals.seaEnvMap = map;
      internals.seaEnvMix = 1;
      internals.applySeaEnvironment();
      return map;
    };

    attach("puerto-plata");
    const firstMap = showReflection();
    const firstSkirt = skirtMaterial(scene);
    expect(firstSkirt.envMap).toBe(firstMap);
    expect(mixOf(firstSkirt)).toBe(1);

    attach("cabarete");
    attach("puerto-plata");
    const backMap = showReflection();
    const skirt = skirtMaterial(scene);
    const openSeaMesh = current!.getRoot().getObjectByName("malecon-open-sea") as THREE.Mesh;
    const openSea = openSeaMesh.material as THREE.MeshStandardMaterial;

    expect(openSea).toBeTruthy();
    expect(openSea!.envMap).toBe(backMap);
    expect(mixOf(openSea!)).toBe(1);
    expect(skirt.envMap).toBe(backMap);
    expect(mixOf(skirt)).toBe(1);
  });
});
