import * as THREE from "three";
import { localTimeToUtc } from "../../environment/solar";
import { lightingFactors, type LightingFactors } from "../../environment/lighting";
import { QUALITY_BUDGETS, particleCount } from "../../environment/quality";
import type { EnvironmentModel } from "../../environment/environment";
import type { EnvironmentConfig, EnvironmentLocation, QualityTier } from "../../environment/types";
import type { ReleasePreset } from "../../environment/releasePreset";
import type { World } from "../../world/types";
import { solarPositionForRender } from "./renderCoordinates";

const LIGHT_HEMI = "environment-hemi";
const LIGHT_SUN = "environment-sun";
const SKY_NAME = "environment-sky";
const CLOUD_NAME = "environment-clouds";
const PRECIP_NAME = "environment-precip";

export interface EnvironmentDebugHook {
  timeS: number;
  presetId: string;
  seed: number;
  windNed: { x: number; y: number; z: number };
  density: number;
  quality: QualityTier;
  particleCount: number;
  lightingOwner: "environment";
  worldLightCount: number;
  frameMs: number;
  paused: boolean;
  sunDir: { x: number; y: number; z: number };
}

export interface EnvironmentRendererOptions {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
}

/**
 * Owns scene lighting, fog, sky and background. Worlds only supply location hints.
 */
export class EnvironmentRenderer {
  readonly hemi: THREE.HemisphereLight;
  readonly sun: THREE.DirectionalLight;
  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly sky: THREE.Mesh;
  private readonly clouds: THREE.Mesh[] = [];
  private precip: THREE.Points | null = null;
  private quality: QualityTier = "medium";
  private effects: typeof import("./weatherEffects") | null = null;
  private effectsLoad: Promise<void> | null = null;
  private lensEffects = true;
  private world: World | null = null;
  private location: EnvironmentLocation = { id: "test-field", origin: { lat: null, lon: null, elevationM: 0 } };
  private timeZone = "America/Toronto";
  private localDate = "2026-06-21";
  private localHour = 12;
  private lastSunUpdate = -1;
  private dayFactor = 1;
  private sunElevationDeg = 90;
  private readonly lighting: LightingFactors = { opticalDepth: 0, cloud: 1, horizon: 1, direct: 1 };
  private precipOffset = new THREE.Vector3();
  private lastSimTime = 0;
  private sunBlendFrom = new THREE.Vector3(0, 1, 0);
  private sunBlendTo = new THREE.Vector3(0, 1, 0);
  private sunBlendStartS = 0;
  private sunBlendDurationS = 0;
  private sunCrossfade = false;
  private sunBlendFromIntensity = 1;
  private sunBlendFromHemi = 1;
  private sunBlendFromDay = 1;
  private sunBlendToHemi = 1;
  private sunBlendToDay = 1;
  private sunBlendSwapped = false;
  private sunBlendZeroFrame = false;
  private sunBlendTargetCaptured = false;
  private precipFadeElapsedS = 0;
  private visualRainMmH = 0;
  private visualSnowMmH = 0;
  private precipFadeFromRain = 0;
  private precipFadeFromSnow = 0;
  private precipFadingOut = false;
  private precipSimTime = 0;
  private previewingPrecip = false;
  private frameMs = 0;
  private patched = new WeakSet<THREE.Material>();
  private readonly wetUniform = { value: 0 };
  private readonly snowUniform = { value: 0 };
  private lensQuad: THREE.Mesh | null = null;
  private lensScene: THREE.Scene | null = null;
  private lensCamera: THREE.OrthographicCamera | null = null;
  private target: THREE.WebGLRenderTarget | null = null;
  private releaseLook: ReleasePreset | null = null;

  constructor(options: EnvironmentRendererOptions) {
    this.scene = options.scene;
    this.renderer = options.renderer;
    this.hemi = new THREE.HemisphereLight(0xe7f3ff, 0x6a7358, 1.05);
    this.hemi.name = LIGHT_HEMI;
    this.sun = new THREE.DirectionalLight(0xfff6e4, 1.35);
    this.sun.name = LIGHT_SUN;
    this.sun.castShadow = false;
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.sky = createSkyDome();
    this.sky.name = SKY_NAME;
    this.scene.add(this.sky);
    this.scene.background = new THREE.Color(0x87b5d9);
    this.scene.fog = new THREE.FogExp2(0x87b5d9, 1.9776 / 30000);
    this.applyQuality("medium");
    void this.loadEffects();
  }

  private loadEffects(): Promise<void> {
    if (!this.effectsLoad) {
      this.effectsLoad = import("./weatherEffects").then((effects) => {
        this.effects = effects;
        this.rebuildClouds();
        this.rebuildPrecip();
      });
    }
    return this.effectsLoad;
  }

  attachWorld(world: World, location: EnvironmentLocation, timeZone: string): void {
    this.detachWorld();
    this.world = world;
    this.location = location;
    this.timeZone = timeZone;
    this.registerMaterials(world.getRoot());
    if (this.releaseLook) this.restyleWater(this.releaseLook);
    this.stripForeignLights();
  }

  detachWorld(): void {
    this.world = null;
  }

  registerMaterials(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      const waterMesh =
        obj.userData.surface === "water" ||
        /water|sea/i.test(obj.name);
      for (const material of materials) {
        if (waterMesh || material.userData.surface === "water") {
          material.userData.surface = "water";
          material.userData.environmentSkipWeather = true;
          continue;
        }
        this.patchMaterial(material);
      }
    });
  }

  setQuality(tier: QualityTier): void {
    this.applyQuality(tier);
  }

  setLensEffects(enabled: boolean): void {
    this.lensEffects = enabled;
  }

  setClock(date: string, hour: number, options?: { transitionS?: number }): void {
    const transitionS = options?.transitionS ?? 0;
    const fromDir = this.sun.position.clone().normalize();
    this.localDate = date;
    this.localHour = hour;
    this.lastSunUpdate = -1;
    if (!(transitionS > 0)) {
      this.sunBlendDurationS = 0;
      this.updateSun();
      return;
    }
    const target = solarPositionForRender(this.location, localTimeToUtc(date, hour, this.timeZone)).direction;
    this.sunBlendFrom.copy(fromDir.lengthSq() > 0 ? fromDir : new THREE.Vector3(target.x, target.y, target.z));
    this.sunBlendTo.set(target.x, target.y, target.z).normalize();
    const angle = Math.acos(THREE.MathUtils.clamp(this.sunBlendFrom.dot(this.sunBlendTo), -1, 1)) * 180 / Math.PI;
    const crossesHorizon = (this.sunBlendFrom.y >= 0) !== (this.sunBlendTo.y >= 0);
    this.sunCrossfade = angle > 90 || crossesHorizon;
    this.sunBlendStartS = this.lastSimTime;
    this.sunBlendDurationS = transitionS;
    this.sunBlendFromIntensity = this.sun.intensity;
    this.sunBlendFromHemi = this.hemi.intensity;
    this.sunBlendFromDay = this.dayFactor;
    this.sunBlendSwapped = false;
    this.sunBlendZeroFrame = false;
    this.sunBlendTargetCaptured = false;
  }

  /**
   * Closest existing look for the slice preset. Hillaire/Hosek sky, auto exposure,
   * and swell stay as gaps; fog, AgX, sea colour, and roughness are applied here.
   */
  applyReleaseLook(preset: ReleasePreset): void {
    this.releaseLook = preset;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    // The interim release look still uses legacy lights (sun ~1.45, sky ~1.05).
    // The preset's photometric exposure (~5e-5) requires lights in lux; applying it
    // here makes every lit surface black. Keep exposure at 1 until physical lighting lands.
    this.renderer.toneMappingExposure = 1;
    const fogColour = new THREE.Color(preset.sky.fogFallbackSrgb);
    this.scene.fog = new THREE.FogExp2(fogColour.getHex(), 1.9776 / preset.sky.visibilityM);
    if (this.scene.background instanceof THREE.Color) this.scene.background.copy(fogColour);
    this.restyleWater(preset);
  }

  private restyleWater(preset: ReleasePreset): void {
    const root = this.world?.getRoot();
    if (!root) return;
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const material of materials) {
        if (material.userData.surface !== "water" && obj.userData.surface !== "water") continue;
        if (material instanceof THREE.MeshStandardMaterial) {
          material.color.set(preset.sea.deepColourSrgb);
          material.roughness = preset.sea.roughness;
          material.metalness = 0;
        }
      }
    });
  }

  applyVisual(
    config: EnvironmentConfig,
    wetness: number,
    snowDepthM: number,
    preview = false,
    simTimeS = this.lastSimTime,
    paused = false,
    precipTarget: EnvironmentConfig = config,
  ): void {
    const visibility = Math.max(50, this.releaseLook?.sky.visibilityM ?? config.visual.visibilityM);
    const fog = this.scene.fog;
    if (fog instanceof THREE.FogExp2) {
      fog.density = 1.9776 / visibility;
    }
    this.wetUniform.value = wetness;
    this.snowUniform.value = snowDepthM;
    const overcast = THREE.MathUtils.smoothstep(config.visual.cloudCover, 0.25, 1);
    const light = lightingFactors(config, this.sunElevationDeg, this.lighting);
    // Convert part of the sunlight intercepted by clouds into diffuse skylight;
    // the remainder is reflected upward by the cloud layer.
    const horizontal = Math.max(0, Math.sin(this.sunElevationDeg * Math.PI / 180));
    const diffused = 1.45 * (1 - light.cloud) *
      Math.min(0.35 * horizontal + 0.15 * this.dayFactor, 0.5 * light.horizon * horizontal);
    this.hemi.intensity = 1.05 + diffused + (snowDepthM > 0.05 ? 0.15 : 0);
    this.sun.intensity = 1.45 * light.direct;
    const skyMat = this.sky.material as THREE.ShaderMaterial;
    if (this.sunBlendDurationS > 0 && this.sunCrossfade) {
      const progress = Math.min(1, Math.max(0, (this.lastSimTime - this.sunBlendStartS) / this.sunBlendDurationS));
      if (!this.sunBlendTargetCaptured) {
        const targetElev = Math.asin(THREE.MathUtils.clamp(this.sunBlendTo.y, -1, 1)) * 180 / Math.PI;
        const targetDay = THREE.MathUtils.smoothstep(targetElev, -4, 3);
        const targetLight = lightingFactors(config, targetElev, this.lighting);
        const targetHorizontal = Math.max(0, Math.sin(targetElev * Math.PI / 180));
        const targetDiffused = 1.45 * (1 - targetLight.cloud) *
          Math.min(0.35 * targetHorizontal + 0.15 * targetDay, 0.5 * targetLight.horizon * targetHorizontal);
        this.sunBlendToHemi = 1.05 + targetDiffused + (snowDepthM > 0.05 ? 0.15 : 0);
        this.sunBlendToDay = targetDay;
        this.sunBlendTargetCaptured = true;
      }
      const targetIntensity = this.sun.intensity;
      if (this.sunBlendZeroFrame || (!this.sunBlendSwapped && progress >= 0.5)) {
        this.sunBlendSwapped = true;
        this.sunBlendZeroFrame = false;
        this.sun.intensity = 0;
      } else if (!this.sunBlendSwapped) {
        const fade = smoothstep01(progress / 0.5);
        this.sun.intensity = this.sunBlendFromIntensity * (1 - fade);
      } else {
        const rise = smoothstep01((progress - 0.5) / 0.5);
        this.sun.intensity = targetIntensity * rise;
      }
      this.hemi.intensity = this.sunBlendFromHemi + (this.sunBlendToHemi - this.sunBlendFromHemi) * progress;
      this.dayFactor = this.sunBlendFromDay + (this.sunBlendToDay - this.sunBlendFromDay) * progress;
      skyMat.uniforms.uDay!.value = this.dayFactor;
    }
    this.sun.visible = this.sun.intensity > 0;
    const horizon = new THREE.Color().setHSL(0.58, 0.35 * (1 - overcast), 0.62 - 0.12 * overcast);
    if (this.releaseLook) {
      const fogColour = new THREE.Color(this.releaseLook.sky.fogFallbackSrgb);
      if (this.scene.fog instanceof THREE.FogExp2) this.scene.fog.color.copy(fogColour);
      if (this.scene.background instanceof THREE.Color) this.scene.background.copy(fogColour);
    } else {
      if (this.scene.fog instanceof THREE.FogExp2) this.scene.fog.color.copy(horizon);
      if (this.scene.background instanceof THREE.Color) this.scene.background.copy(horizon);
    }
    skyMat.uniforms.uOvercast!.value = overcast;
    skyMat.uniforms.uHorizon!.value.copy(horizon);
    this.updatePrecipCount(precipTarget, preview, simTimeS, paused);
    for (const cloud of this.clouds) {
      const mat = cloud.material as THREE.ShaderMaterial;
      mat.uniforms.uCover!.value = config.visual.cloudCover;
    }
  }

  update(
    camera: THREE.PerspectiveCamera,
    simTimeS: number,
    model: EnvironmentModel,
    paused: boolean,
    windNed: { x: number; y: number; z: number },
    preview: EnvironmentConfig | null = null,
  ): void {
    const started = performance.now();
    this.stripForeignLights();
    this.sky.position.copy(camera.position);
    for (const cloud of this.clouds) {
      cloud.position.set(camera.position.x, cloud.position.y, camera.position.z);
    }
    if (!paused) {
      const dt = Math.max(0, simTimeS - this.lastSimTime);
      this.precipOffset.x += windNed.y * dt;
      this.precipOffset.y += -windNed.z * dt;
      this.precipOffset.z += -windNed.x * dt;
    }
    this.lastSimTime = simTimeS;
    if (this.precip) {
      const mat = this.precip.material as THREE.ShaderMaterial;
      mat.uniforms.uTime!.value = paused ? mat.uniforms.uTime!.value : simTimeS;
      mat.uniforms.uOffset!.value.copy(this.precipOffset);
      mat.uniforms.uCamera!.value.copy(camera.position);
      this.precip.position.copy(camera.position);
    }
    for (const cloud of this.clouds) {
      const mat = cloud.material as THREE.ShaderMaterial;
      mat.uniforms.uTime!.value = paused ? mat.uniforms.uTime!.value : simTimeS;
    }
    this.advanceSunBlend(simTimeS, paused);
    if (this.sunBlendDurationS > 0 || simTimeS - this.lastSunUpdate >= 1 || this.lastSunUpdate < 0) {
      this.updateSun();
      this.lastSunUpdate = simTimeS;
    }
    this.applyVisual(
      preview ?? model.state.config,
      model.state.wetness,
      model.state.snowDepthM,
      preview !== null,
      simTimeS,
      paused,
      preview ?? model.appliedConfig,
    );
    this.frameMs = performance.now() - started;
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, fpv: boolean): void {
    const useLens = this.lensEffects && QUALITY_BUDGETS[this.quality].lens && fpv && this.wetUniform.value > 0.05;
    if (!useLens) {
      renderer.render(scene, camera);
      return;
    }
    this.ensureLens(renderer);
    const currentTone = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(this.target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.toneMapping = currentTone;
    const lensMat = this.lensQuad!.material as THREE.ShaderMaterial;
    lensMat.uniforms.tScene!.value = this.target!.texture;
    lensMat.uniforms.uWet!.value = this.wetUniform.value;
    renderer.render(this.lensScene!, this.lensCamera!);
  }

  resize(width: number, height: number, pixelRatio: number): void {
    const cap = QUALITY_BUDGETS[this.quality].pixelRatio;
    const ratio = Math.min(pixelRatio, cap, 2);
    this.renderer.setPixelRatio(ratio);
    if (this.target) this.target.setSize(Math.max(1, width * ratio), Math.max(1, height * ratio));
  }

  debugHook(model: EnvironmentModel, paused: boolean, windNed: { x: number; y: number; z: number }, density: number): EnvironmentDebugHook {
    return {
      timeS: model.state.timeS,
      presetId: model.state.config.id,
      seed: model.state.seed,
      windNed: { ...windNed },
      density,
      quality: this.quality,
      particleCount: this.precip?.visible ? this.precip.geometry.drawRange.count : 0,
      lightingOwner: "environment",
      worldLightCount: this.countWorldLights(),
      frameMs: this.frameMs,
      paused,
      sunDir: this.sunDirection(),
    };
  }

  dispose(): void {
    this.scene.remove(this.hemi, this.sun, this.sun.target, this.sky);
    this.hemi.dispose();
    this.sun.dispose();
    this.sky.geometry.dispose();
    (this.sky.material as THREE.Material).dispose();
    for (const cloud of this.clouds) {
      this.scene.remove(cloud);
      cloud.geometry.dispose();
      (cloud.material as THREE.Material).dispose();
    }
    this.clouds.length = 0;
    if (this.precip) {
      this.scene.remove(this.precip);
      this.precip.geometry.dispose();
      (this.precip.material as THREE.Material).dispose();
      this.precip = null;
    }
    this.target?.dispose();
    this.lensQuad?.geometry.dispose();
    (this.lensQuad?.material as THREE.Material | undefined)?.dispose();
  }

  private applyQuality(tier: QualityTier): void {
    this.quality = tier;
    const budget = QUALITY_BUDGETS[tier];
    this.renderer.shadowMap.enabled = budget.shadows > 0;
    this.sun.castShadow = budget.shadows > 0;
    if (budget.shadows > 0) {
      this.sun.shadow.mapSize.set(budget.shadows, budget.shadows);
      this.sun.shadow.camera.near = 1;
      this.sun.shadow.camera.far = 400;
      this.sun.shadow.camera.left = -80;
      this.sun.shadow.camera.right = 80;
      this.sun.shadow.camera.top = 80;
      this.sun.shadow.camera.bottom = -80;
    }
    this.rebuildClouds();
    this.rebuildPrecip();
  }

  sunDirection(): { x: number; y: number; z: number } {
    return { x: this.sun.position.x, y: this.sun.position.y, z: this.sun.position.z };
  }

  private updateSun(): void {
    const utc = localTimeToUtc(this.localDate, this.localHour, this.timeZone);
    const { direction } = solarPositionForRender(this.location, utc);
    let dir = new THREE.Vector3(direction.x, direction.y, direction.z).normalize();
    if (this.sunBlendDurationS > 0) {
      const progress = Math.min(1, Math.max(0, (this.lastSimTime - this.sunBlendStartS) / this.sunBlendDurationS));
      const curved = progress * progress * (3 - 2 * progress);
      if (!this.sunCrossfade) {
        dir = slerpDirection(this.sunBlendFrom, this.sunBlendTo, curved);
      } else if (!this.sunBlendSwapped && progress < 0.5) {
        dir = this.sunBlendFrom.clone();
      } else {
        if (!this.sunBlendSwapped) this.sunBlendZeroFrame = true;
        this.sunBlendSwapped = true;
        dir = this.sunBlendTo.clone();
      }
      if (progress >= 1) this.sunBlendDurationS = 0;
    }
    const dist = 200;
    this.sun.position.set(dir.x * dist, dir.y * dist, dir.z * dist);
    this.sun.target.position.set(0, 0, 0);
    const elev = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)) * 180 / Math.PI;
    this.sunElevationDeg = elev;
    const day = THREE.MathUtils.smoothstep(elev, -4, 3);
    this.dayFactor = day;
    const warm = THREE.MathUtils.clamp(1 - elev / 40, 0, 1);
    this.sun.color.setRGB(1, 0.96 - 0.18 * warm, 0.88 - 0.28 * warm);
    const skyMat = this.sky.material as THREE.ShaderMaterial;
    skyMat.uniforms.uSunDir!.value.copy(dir);
    skyMat.uniforms.uDay!.value = day;
  }

  private advanceSunBlend(simTimeS: number, paused: boolean): void {
    if (this.sunBlendDurationS <= 0 || paused) return;
    this.lastSimTime = simTimeS;
  }

  private rebuildClouds(): void {
    for (const cloud of this.clouds) {
      this.scene.remove(cloud);
      cloud.geometry.dispose();
      (cloud.material as THREE.Material).dispose();
    }
    this.clouds.length = 0;
    if (!this.effects) return;
    const layers = QUALITY_BUDGETS[this.quality].cloudLayers;
    for (let i = 0; i < layers; i++) {
      const mesh = this.effects.createCloudLayer(8000 + i * 400, i);
      mesh.name = `${CLOUD_NAME}-${i}`;
      this.scene.add(mesh);
      this.clouds.push(mesh);
    }
  }

  private rebuildPrecip(): void {
    if (this.precip) {
      this.scene.remove(this.precip);
      this.precip.geometry.dispose();
      (this.precip.material as THREE.Material).dispose();
    }
    if (!this.effects) return;
    const budget = QUALITY_BUDGETS[this.quality];
    const count = Math.max(budget.rainParticles, budget.snowParticles);
    this.precip = this.effects.createPrecip(count, budget.precipVolume);
    this.precip.name = PRECIP_NAME;
    this.scene.add(this.precip);
  }

  private updatePrecipCount(config: EnvironmentConfig, preview: boolean, simTimeS: number, paused: boolean): void {
    if (!this.precip) return;
    const targetRain = config.precipitation.rainMmH;
    const targetSnow = config.precipitation.snowWaterMmH;
    if (preview) {
      this.visualRainMmH = targetRain;
      this.visualSnowMmH = targetSnow;
      this.precipFadingOut = false;
      this.previewingPrecip = true;
    } else {
      if (this.previewingPrecip) {
        this.visualRainMmH = targetRain;
        this.visualSnowMmH = targetSnow;
        this.precipFadingOut = false;
        this.previewingPrecip = false;
        this.precipSimTime = simTimeS;
      }
    }
    if (!preview && !paused) {
      const dt = Math.max(0, simTimeS - this.precipSimTime);
      this.precipSimTime = simTimeS;
      const rising = targetRain > this.visualRainMmH + 1e-6 || targetSnow > this.visualSnowMmH + 1e-6;
      const falling = targetRain < this.visualRainMmH - 1e-6 || targetSnow < this.visualSnowMmH - 1e-6;
      const stopping = targetRain <= 0.05 && targetSnow <= 0.05;
      if (rising) {
        this.visualRainMmH = targetRain;
        this.visualSnowMmH = targetSnow;
        this.precipFadingOut = false;
        this.precipFadeElapsedS = 0;
      } else if (stopping && (this.visualRainMmH > 0.05 || this.visualSnowMmH > 0.05 || this.precipFadingOut)) {
        if (!this.precipFadingOut) {
          this.precipFadeFromRain = this.visualRainMmH;
          this.precipFadeFromSnow = this.visualSnowMmH;
          this.precipFadeElapsedS = 0;
          this.precipFadingOut = true;
        }
        this.precipFadeElapsedS += dt;
        const u = Math.min(1, this.precipFadeElapsedS / 1.5);
        const remain = 1 - u * u * (3 - 2 * u);
        this.visualRainMmH = this.precipFadeFromRain * remain;
        this.visualSnowMmH = this.precipFadeFromSnow * remain;
        if (remain <= 0) {
          this.visualRainMmH = 0;
          this.visualSnowMmH = 0;
          this.precipFadingOut = false;
        }
      } else if (falling) {
        this.visualRainMmH = targetRain;
        this.visualSnowMmH = targetSnow;
      }
    } else {
      this.precipSimTime = simTimeS;
    }
    const count = particleCount(this.quality, this.visualRainMmH, this.visualSnowMmH);
    this.precip.geometry.setDrawRange(0, count);
    this.precip.visible = count > 0;
    const mat = this.precip.material as THREE.ShaderMaterial;
    mat.uniforms.uSnow!.value = this.visualSnowMmH > 0.05 ? 1 : 0;
    const volume = QUALITY_BUDGETS[this.quality].precipVolume;
    mat.uniforms.uVolume!.value.set(volume[0], volume[1], volume[2]);
  }

  private patchMaterial(material: THREE.Material): void {
    if (this.patched.has(material)) return;
    if (material.userData.environmentSkipWeather === true || material.userData.surface === "water") return;
    if (!(material instanceof THREE.MeshStandardMaterial) && !(material instanceof THREE.MeshPhysicalMaterial)) return;
    this.patched.add(material);
    const previous = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
      previous?.call(material, shader, renderer);
      shader.uniforms.uWetness = this.wetUniform;
      shader.uniforms.uSnowDepth = this.snowUniform;
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <color_fragment>",
        `#include <color_fragment>
         diffuseColor.rgb *= mix(1.0, 0.82, clamp(uWetness, 0.0, 1.0));
         float snowCover = 1.0 - exp(-uSnowDepth / 0.04);
         diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.94, 0.97), clamp(snowCover, 0.0, 0.65));`,
      );
      shader.fragmentShader = `uniform float uWetness;\nuniform float uSnowDepth;\n${shader.fragmentShader}`;
    };
    material.needsUpdate = true;
  }

  private stripForeignLights(): void {
    const remove: THREE.Object3D[] = [];
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Light && obj.name !== LIGHT_HEMI && obj.name !== LIGHT_SUN) {
        remove.push(obj);
      }
    });
    for (const light of remove) light.parent?.remove(light);
  }

  private countWorldLights(): number {
    let count = 0;
    this.world?.getRoot().traverse((obj) => {
      if (obj instanceof THREE.Light) count += 1;
    });
    return count;
  }

  private ensureLens(renderer: THREE.WebGLRenderer): void {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    if (!this.target) {
      this.target = new THREE.WebGLRenderTarget(size.x, size.y, {
        depthBuffer: true,
        colorSpace: THREE.SRGBColorSpace,
      });
    }
    if (!this.lensScene) {
      this.lensScene = new THREE.Scene();
      this.lensCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          tScene: { value: null },
          uWet: { value: 0 },
        },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
        fragmentShader: `
          uniform sampler2D tScene; uniform float uWet; varying vec2 vUv;
          void main(){
            vec2 uv = vUv;
            float drop = uWet * 0.04 * sin(uv.x * 40.0) * cos(uv.y * 28.0);
            vec4 color = texture2D(tScene, uv + drop * 0.008);
            gl_FragColor = color;
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        toneMapped: true,
        depthTest: false,
        depthWrite: false,
      });
      this.lensQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      this.lensScene.add(this.lensQuad);
    }
  }
}

function createSkyDome(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uOvercast: { value: 0.1 },
      uDay: { value: 1 },
      uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.2) },
      uHorizon: { value: new THREE.Color(0x87b5d9) },
    },
    vertexShader: `
      varying vec3 vDir;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main(){
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      varying vec3 vDir;
      uniform float uOvercast; uniform float uDay; uniform vec3 uSunDir; uniform vec3 uHorizon;
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main(){
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 zenith = mix(vec3(0.05, 0.08, 0.16), vec3(0.25, 0.48, 0.82), uDay);
        vec3 color = mix(uHorizon, zenith, pow(h, 0.65));
        color = mix(color, vec3(0.62, 0.64, 0.67), uOvercast * 0.75);
        float sun = pow(max(dot(normalize(vDir), normalize(uSunDir)), 0.0), 350.0) * uDay * (1.0 - uOvercast);
        color += vec3(1.0, 0.92, 0.75) * sun;
        gl_FragColor = vec4(color, 1.0);
        #include <logdepthbuf_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(18000, 24, 16), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  return mesh;
}

function smoothstep01(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
}

function slerpDirection(from: THREE.Vector3, to: THREE.Vector3, t: number): THREE.Vector3 {
  const dot = THREE.MathUtils.clamp(from.dot(to), -1, 1);
  const omega = Math.acos(dot);
  if (omega < 1e-6) return to.clone();
  const sin = Math.sin(omega);
  const a = Math.sin((1 - t) * omega) / sin;
  const b = Math.sin(t * omega) / sin;
  return new THREE.Vector3(
    from.x * a + to.x * b,
    from.y * a + to.y * b,
    from.z * a + to.z * b,
  ).normalize();
}

