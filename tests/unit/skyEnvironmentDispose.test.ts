import { afterEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { SkyEnvironment } from "../../src/render/environment/skyEnvironment";
import { EnvironmentRenderer } from "../../src/render/environment/environmentRenderer";
import { createCalmSeaMaterial } from "../../src/render/environment/calmSeaMaterial";
import { createReleaseSkyMaterial } from "../../src/render/environment/releaseSky";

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

/** Replace PMREMGenerator.fromScene with a fake that returns a disposable render target. */
function mockFromScene() {
  const targets: { dispose: ReturnType<typeof vi.fn>; texture: THREE.Texture }[] = [];
  const spy = vi.spyOn(THREE.PMREMGenerator.prototype, "fromScene").mockImplementation(() => {
    const target = { texture: new THREE.Texture(), dispose: vi.fn() };
    targets.push(target);
    return target as unknown as THREE.WebGLCubeRenderTarget;
  });
  return { targets, spy };
}

describe("sky environment resource disposal (F23-3)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("disposes the PMREMGenerator after every capture and the previous target on recapture", () => {
    const { targets } = mockFromScene();
    const generatorDispose = vi.spyOn(THREE.PMREMGenerator.prototype, "dispose");
    const sky = new SkyEnvironment(fakeRenderer());
    const skyMaterial = createReleaseSkyMaterial();

    sky.update(skyMaterial, "sun-a");
    expect(targets).toHaveLength(1);
    expect(generatorDispose).toHaveBeenCalledTimes(1);
    expect(sky.hasGenerator).toBe(false);

    // Same key: no new capture.
    sky.update(skyMaterial, "sun-a");
    expect(targets).toHaveLength(1);

    // Sun change: recapture; the previous capture is kept for the cross-fade, generator freed again.
    sky.update(skyMaterial, "sun-b");
    expect(targets).toHaveLength(2);
    expect(targets[0]!.dispose).not.toHaveBeenCalled();
    expect(sky.previousTexture).toBe(targets[0]!.texture);
    sky.releasePrevious();
    expect(targets[0]!.dispose).toHaveBeenCalledTimes(1);
    expect(sky.previousTexture).toBeNull();
    expect(targets[1]!.dispose).not.toHaveBeenCalled();
    expect(generatorDispose).toHaveBeenCalledTimes(2);
    expect(sky.hasGenerator).toBe(false);

    sky.dispose();
    expect(targets[1]!.dispose).toHaveBeenCalledTimes(1);
    expect(sky.texture).toBeNull();
  });

  it("EnvironmentRenderer.dispose frees the sky environment and clears it from the sea materials", () => {
    const { targets } = mockFromScene();
    const scene = new THREE.Scene();
    const env = new EnvironmentRenderer({ scene, renderer: fakeRenderer() });
    const sky = new SkyEnvironment(fakeRenderer());
    const tex = sky.update(createReleaseSkyMaterial(), "sun-a")!;
    const sea = createCalmSeaMaterial();
    sea.envMap = tex;
    const internals = env as unknown as {
      skyEnvironment: SkyEnvironment | null;
      seaEnvMap: THREE.Texture | null;
      seaEnvBuilt: boolean;
      seaMaterials: THREE.MeshStandardMaterial[];
    };
    internals.skyEnvironment = sky;
    internals.seaEnvMap = tex;
    internals.seaEnvBuilt = true;
    internals.seaMaterials = [sea];
    const skyDispose = vi.spyOn(sky, "dispose");

    env.dispose();

    expect(skyDispose).toHaveBeenCalledTimes(1);
    expect(targets[0]!.dispose).toHaveBeenCalledTimes(1);
    expect(sea.envMap).toBeNull();
    expect(internals.skyEnvironment).toBeNull();
    expect(internals.seaEnvMap).toBeNull();
  });

  it("a world switch (detachWorld) frees the sky environment", () => {
    const { targets } = mockFromScene();
    const env = new EnvironmentRenderer({ scene: new THREE.Scene(), renderer: fakeRenderer() });
    const sky = new SkyEnvironment(fakeRenderer());
    sky.update(createReleaseSkyMaterial(), "sun-a");
    const internals = env as unknown as { skyEnvironment: SkyEnvironment | null; seaEnvBuilt: boolean };
    internals.skyEnvironment = sky;
    internals.seaEnvBuilt = true;

    env.detachWorld();

    expect(targets[0]!.dispose).toHaveBeenCalledTimes(1);
    expect(internals.skyEnvironment).toBeNull();
    expect(internals.seaEnvBuilt).toBe(false);
  });
});
