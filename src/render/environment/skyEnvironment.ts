import * as THREE from "three";

/**
 * Reflection source for the calm sea: the release sky rendered into a small cube map and
 * prefiltered with PMREM, so the sea reflects sky radiance (roughness selects the mip).
 *
 * PERF (cost item for the rendering-performance pass): each update renders the sky 6 times into
 * a 64 px cube target plus the PMREM blur passes. It runs only when the sun direction or the
 * sky illuminance changes (time-of-day slider, sun blend), never per frame otherwise.
 */
export class SkyEnvironment {
  private pmrem: THREE.PMREMGenerator | null = null;
  private target: THREE.WebGLRenderTarget | null = null;
  private readonly envScene = new THREE.Scene();
  private dome: THREE.Mesh | null = null;
  private captureMaterial: THREE.ShaderMaterial | null = null;
  private lastKey = "";
  /** Previous capture, kept alive while the sea cross-fades to the current one. */
  private previous: THREE.WebGLRenderTarget | null = null;
  /** Number of captures, for debugging and perf measurement. */
  captures = 0;
  lastCaptureMs = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  get texture(): THREE.Texture | null {
    return this.target?.texture ?? null;
  }

  /** The capture before the current one, or null. */
  get previousTexture(): THREE.Texture | null {
    return this.previous?.texture ?? null;
  }

  /** Free the previous capture once the cross-fade has finished. */
  releasePrevious(): void {
    this.previous?.dispose();
    this.previous = null;
  }

  /**
   * Re-render when the key (sun direction and illuminance) changed. The sky material is shared
   * with the visible dome; tone mapping and output colour space are disabled during capture so
   * the cube stores linear radiance.
   */
  update(skyMaterial: THREE.ShaderMaterial, key: string): THREE.Texture | null {
    if (key === this.lastKey && this.target) return this.target.texture;
    const started = performance.now();
    if (!this.captureMaterial) {
      // Half-float environment maps top out at 65504. The sun disc (up to 1e6) overflowed it
      // and drew a black reflection on the sea. Cox-Munk glitter renders the sun on the water.
      const fragmentShader = skyMaterial.fragmentShader
        .replace("if (disc > 0.0 && vDir.y > -0.02) {", "if (false) {")
        .replace("L = clamp(L, vec3(0.0), vec3(1.0e6));", "L = clamp(L, vec3(0.0), vec3(60000.0));");
      this.captureMaterial = new THREE.ShaderMaterial({
        side: skyMaterial.side,
        depthWrite: false,
        uniforms: skyMaterial.uniforms,
        vertexShader: skyMaterial.vertexShader,
        fragmentShader,
      });
    }
    if (!this.dome) {
      this.dome = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 16), this.captureMaterial);
      this.dome.frustumCulled = false;
      this.envScene.add(this.dome);
    }
    if (!this.pmrem) this.pmrem = new THREE.PMREMGenerator(this.renderer);
    const renderer = this.renderer;
    const tone = renderer.toneMapping;
    const exposure = renderer.toneMappingExposure;
    const space = renderer.outputColorSpace;
    const rt = renderer.getRenderTarget();
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    try {
      const next = this.pmrem.fromScene(this.envScene, 0, 1, 5000, { size: 64 });
      // Keep the previous capture for the cross-fade; an older one still fading is freed.
      this.previous?.dispose();
      this.previous = this.target;
      this.target = next;
    } finally {
      // F23-3: the generator's internal cube/blur targets are only needed during the capture.
      this.releaseGenerator();
      renderer.setRenderTarget(rt);
      renderer.toneMapping = tone;
      renderer.toneMappingExposure = exposure;
      renderer.outputColorSpace = space;
    }
    this.lastKey = key;
    this.captures += 1;
    this.lastCaptureMs = performance.now() - started;
    return this.target?.texture ?? null;
  }

  /**
   * Free the PMREMGenerator and its internal targets and materials. The captured PMREM itself is a
   * separate render target and stays valid. Called after every capture, so no generator resources
   * are held between captures.
   */
  releaseGenerator(): void {
    this.pmrem?.dispose();
    this.pmrem = null;
  }

  /** True while a PMREMGenerator is alive (for tests and debugging). */
  get hasGenerator(): boolean {
    return this.pmrem !== null;
  }

  dispose(): void {
    this.previous?.dispose();
    this.previous = null;
    this.target?.dispose();
    this.target = null;
    this.pmrem?.dispose();
    this.pmrem = null;
    this.dome?.geometry.dispose();
    this.dome = null;
    this.captureMaterial?.dispose();
    this.captureMaterial = null;
  }
}
