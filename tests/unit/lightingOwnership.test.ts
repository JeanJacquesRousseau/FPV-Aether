import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { EnvironmentRenderer } from "../../src/render/environment/environmentRenderer";
import { EnvironmentModel } from "../../src/environment/environment";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("lighting ownership", () => {
  it("does not let worlds create lights, fog, or background", () => {
    const testField = readFileSync(join(root, "src/world/testField.ts"), "utf8");
    const geodata = readFileSync(join(root, "src/world/geodataWorld.ts"), "utf8");
    for (const source of [testField, geodata]) {
      expect(source).not.toMatch(/HemisphereLight|DirectionalLight|AmbientLight/);
      expect(source).not.toMatch(/scene\.background|scene\.fog/);
    }
  });

  it("creates environment-owned lights on the scene", () => {
    const scene = new THREE.Scene();
    const canvas = {
      width: 16,
      height: 16,
    };
    const renderer = {
      shadowMap: { enabled: false },
      setPixelRatio() {},
      getDrawingBufferSize(target: THREE.Vector2) {
        return target.set(16, 16);
      },
      setRenderTarget() {},
      render() {},
    } as unknown as THREE.WebGLRenderer;
    void canvas;
    const env = new EnvironmentRenderer({ scene, renderer });
    const lights: THREE.Light[] = [];
    scene.traverse((obj) => {
      if (obj instanceof THREE.Light) lights.push(obj);
    });
    expect(lights.map((light) => light.name).sort()).toEqual(["environment-hemi", "environment-sun"]);
    expect(scene.fog).toBeInstanceOf(THREE.FogExp2);
    expect(scene.background).toBeInstanceOf(THREE.Color);
    const model = new EnvironmentModel();
    const hook = env.debugHook(model, false, { x: 0, y: 0, z: 0 }, 1.225);
    expect(hook.lightingOwner).toBe("environment");
    env.dispose();
  });
});
