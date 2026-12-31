import * as THREE from "three";

/**
 * Sky-PMREM environment lighting for PBR materials (terrain, buildings, drone).
 *
 * The release sky is captured into a PMREM for the calm sea (skyEnvironment.ts). The same capture
 * becomes scene.environment, so every MeshStandard/Physical/Lambert/Phong material without its own
 * envMap receives sky irradiance that depends on the surface normal: shaded sides take the sky on
 * their side, tinted by the sky colour, instead of the flat hemisphere fill.
 *
 * Calibration. Three's hemisphere light gives an upward face the irradiance skyColour * intensity,
 * and the release lighting sets intensity from the sky diffuse illuminance. Three r188's PMREM
 * diffuse lookup returns PI * L(n) * envMapIntensity, where L is the prefiltered radiance in the
 * normal direction at the highest mip. So
 *     environmentIntensity = E_up(hemisphere) / (PI * L_up)
 * measured from the capture itself (PmremIrradianceProbe) keeps an upward face as bright as before.
 *
 * The hemisphere is not removed: while environment lighting fades in, its sky colour fades to its
 * ground colour, so it becomes a uniform ground-bounce fill (ground albedo x global illuminance)
 * on every face, which the sky-only capture does not contain.
 *
 * Per-material override. Three uses scene.environmentIntensity only while material.envMap is null,
 * and material.envMapIntensity when the material has its own envMap. A material can scale the
 * environment light with `material.userData.envIntensityScale` (a finite number >= 0, default 1).
 * Materials with a scale other than 1, or whose envMapIntensity was authored to a value other
 * than 1 (for example the DJI FPV canopy at 0.35), get the sky PMREM assigned as their own envMap
 * and envMapIntensity = environmentIntensity * scale. Scale 0 removes the environment light.
 */

/**
 * Tier hook. Low keeps the hemisphere fill only; Medium, High and (when the tiers PR adds it) Ultra
 * get environment lighting. The tiers PR can edit this table or call setEnvLightingOverride().
 */
export const ENV_LIGHTING_BY_TIER: Record<string, boolean> = {
  low: false,
  medium: true,
  high: true,
  ultra: true,
};

let tierOverride: boolean | null = null;
/** Runtime override for the tiers PR or QA (null = follow ENV_LIGHTING_BY_TIER). */
export function setEnvLightingOverride(enabled: boolean | null): void {
  tierOverride = enabled;
}
export function envLightingForTier(tier: string): boolean {
  if (tierOverride !== null) return tierOverride;
  return ENV_LIGHTING_BY_TIER[tier] ?? true;
}

/** Used when the GPU measurement is unavailable. */
export const ENV_INTENSITY_FALLBACK = 1;

/** Recapture: relative change of the up-face irradiance above which the swap is bridged by a fade. */
export const ENV_RECAPTURE_BRIDGE_THRESHOLD = 0.08;

export function luminance(c: THREE.Vector3): number {
  return 0.2126 * c.x + 0.7152 * c.y + 0.0722 * c.z;
}

const PROBE_W = 6;

/**
 * Draws the PMREM diffuse lookup for the six axis directions (+x, -x, +y up, -y, +z, -z) into a
 * 6x1 float target and reads it back. Returns PI * L for each direction, i.e. the irradiance a
 * white Lambert face would get per unit envMapIntensity.
 */
export class PmremIrradianceProbe {
  private target: THREE.WebGLRenderTarget | null = null;
  private material: THREE.ShaderMaterial | null = null;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: THREE.Mesh | null = null;

  measure(renderer: THREE.WebGLRenderer, pmrem: THREE.Texture): THREE.Vector3[] | null {
    if (typeof renderer.readRenderTargetPixels !== "function") return null;
    try {
      if (!this.target) {
        this.target = new THREE.WebGLRenderTarget(PROBE_W, 1, {
          type: THREE.FloatType,
          format: THREE.RGBAFormat,
          depthBuffer: false,
          stencilBuffer: false,
        });
        this.material = new THREE.ShaderMaterial({
          uniforms: { envMap: { value: null } },
          depthTest: false,
          depthWrite: false,
          vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
          fragmentShader: `
            uniform samplerCube envMap;
            varying vec2 vUv;
            void main() {
              float i = floor(vUv.x * 6.0);
              vec3 d = i < 0.5 ? vec3(1.0, 0.0, 0.0) : i < 1.5 ? vec3(-1.0, 0.0, 0.0) : i < 2.5 ? vec3(0.0, 1.0, 0.0)
                     : i < 3.5 ? vec3(0.0, -1.0, 0.0) : i < 4.5 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 0.0, -1.0);
              // Same lookup as getIBLIrradiance(): the most blurred mip. Lod is clamped to the last level.
              gl_FragColor = vec4(textureLod(envMap, d, 16.0).rgb, 1.0);
            }`,
        });
        this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
        this.quad.frustumCulled = false;
        this.scene.add(this.quad);
      }
      this.material!.uniforms.envMap!.value = pmrem;
      const prevTarget = renderer.getRenderTarget();
      const prevTone = renderer.toneMapping;
      const prevSpace = renderer.outputColorSpace;
      const buf = new Float32Array(PROBE_W * 4);
      try {
        renderer.toneMapping = THREE.NoToneMapping;
        renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
        renderer.setRenderTarget(this.target);
        renderer.render(this.scene, this.camera);
        renderer.readRenderTargetPixels(this.target, 0, 0, PROBE_W, 1, buf);
      } finally {
        renderer.setRenderTarget(prevTarget);
        renderer.toneMapping = prevTone;
        renderer.outputColorSpace = prevSpace;
      }
      const out: THREE.Vector3[] = [];
      for (let f = 0; f < PROBE_W; f++) {
        const o = f * 4;
        out.push(new THREE.Vector3(buf[o]! * Math.PI, buf[o + 1]! * Math.PI, buf[o + 2]! * Math.PI));
      }
      if (out.some((v) => !Number.isFinite(v.x + v.y + v.z) || v.x + v.y + v.z <= 0)) return null;
      return out;
    } catch {
      return null;
    }
  }

  dispose(): void {
    this.target?.dispose();
    this.target = null;
    this.material?.dispose();
    this.material = null;
    this.quad?.geometry.dispose();
    this.quad = null;
  }
}

type StdMat = THREE.MeshStandardMaterial;

interface ScaledEntry {
  /** envMapIntensity authored by the material owner before we changed it. */
  authored: number;
  /** The envMap we assigned (to recognise our own assignment later). */
  assigned: THREE.Texture | null;
}

/** Tracks PBR materials that need a per-material environment intensity. */
export class EnvIntensityOverrides {
  private readonly entries = new Map<StdMat, ScaledEntry>();

  private static isLit(m: THREE.Material): m is StdMat {
    const s = m as StdMat;
    return !!(s.isMeshStandardMaterial || (m as THREE.MeshLambertMaterial).isMeshLambertMaterial || (m as THREE.MeshPhongMaterial).isMeshPhongMaterial);
  }

  /** Scale for a material, or null when it uses the global intensity unchanged. */
  scaleOf(m: THREE.Material): number | null {
    if (!EnvIntensityOverrides.isLit(m)) return null;
    const hook = m.userData?.envIntensityScale;
    if (typeof hook === "number" && Number.isFinite(hook) && hook >= 0) return hook === 1 ? null : hook;
    const entry = this.entries.get(m as StdMat);
    const authored = entry ? entry.authored : (m as StdMat).envMapIntensity;
    return typeof authored === "number" && Math.abs(authored - 1) > 1e-6 ? authored : null;
  }

  /**
   * Bring one material in line. `env` is the current sky PMREM (null = environment lighting off),
   * `intensity` the current global environment intensity (already faded).
   */
  apply(m: THREE.Material, env: THREE.Texture | null, intensity: number, isSea: (m: THREE.Material) => boolean): void {
    if (!EnvIntensityOverrides.isLit(m) || isSea(m)) return;
    const std = m as StdMat;
    const scale = env ? this.scaleOf(std) : null;
    const entry = this.entries.get(std);
    if (scale === null) {
      if (entry) this.restore(std, entry);
      return;
    }
    if (scale === 0) {
      // No environment light: a black envMap of our own would still cost a sample; use intensity 0.
    }
    const e = entry ?? { authored: std.envMapIntensity, assigned: null };
    if (std.envMap !== env) {
      std.envMap = env;
      std.needsUpdate = true;
    }
    e.assigned = env;
    this.entries.set(std, e);
    std.envMapIntensity = intensity * scale;
  }

  private restore(std: StdMat, entry: ScaledEntry): void {
    if (std.envMap === entry.assigned) {
      std.envMap = null;
      std.needsUpdate = true;
    }
    std.envMapIntensity = entry.authored;
    this.entries.delete(std);
  }

  /** Restore every tracked material (environment lighting off, world switch, dispose). */
  restoreAll(): void {
    for (const [m, e] of this.entries) this.restore(m, e);
  }

  get size(): number {
    return this.entries.size;
  }
}
