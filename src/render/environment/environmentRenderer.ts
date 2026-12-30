import * as THREE from "three";
import { localTimeToUtc } from "../../environment/solar";
import { lightingFactors, type LightingFactors } from "../../environment/lighting";
import { QUALITY_BUDGETS, particleCount } from "../../environment/quality";
import type { EnvironmentModel } from "../../environment/environment";
import type { EnvironmentConfig, EnvironmentLocation, QualityTier } from "../../environment/types";
import type { ReleasePreset } from "../../environment/releasePreset";
import type { World } from "../../world/types";
import { solarPositionForRender } from "./renderCoordinates";
import { PUERTO_PLATA_CALM_SUNNY, RELEASE_EXPOSURE_COMP_EV } from "../../environment/releasePreset";
import {
  AutoExposure, clearSkyLighting, directSunBelowHorizonFactor, lowSunSkyRadianceScale, toneMappingExposureForEv100,
  twilightDiffuseLux, twilightSkyScale,
  type ClearSkyInputs,
} from "../../environment/clearSky";
import {
  localCivilToUtcMs, normalizeTimeOfDay, reflectionFadeProgress,
  type TimeOfDay, type TimeOfDayInput, type TimeOfDayOptions,
} from "../../environment/timeOfDay";
import {
  applyCalmSea, createSeaHorizonSkirt, seaHorizonSkirtY,
  setCalmSeaEnvironment, setCalmSeaEnvironmentMix, setCalmSeaSkyDiffuse, setCalmSeaPreviousEnvironment, setCalmSeaSun, setCalmSeaTime, type WaterDepthSampler,
} from "./calmSeaMaterial";
import { SkyEnvironment } from "./skyEnvironment";
import {
  ENV_INTENSITY_FALLBACK, ENV_RECAPTURE_BRIDGE_THRESHOLD, EnvIntensityOverrides, PmremIrradianceProbe,
  envLightingForTier, luminance,
} from "./skyEnvLighting";
export { ENV_LIGHTING_BY_TIER, setEnvLightingOverride } from "./skyEnvLighting";
import { applyMapMaterialAlbedos, materialTableFromWorld, meanTableAlbedo } from "./materialAlbedo";
import { clampSceneEvToDjiFpv, DJI_FPV_EV100_MIN, type DjiColourProfile } from "../../environment/djiFpvCamera";
export type { TimeOfDay, TimeOfDayInput, TimeOfDayOptions } from "../../environment/timeOfDay";
import { applyAerialPerspective, createReleaseSkyMaterial } from "./releaseSky";

/** Metered EV: clear-sky model EV, offset so the default sun lands on the preset EV100. */
function clearSkyEv(modelEv100: number, presetEv100: number): number {
  return modelEv100 + (presetEv100 - RELEASE_MODEL_EV_AT_DEFAULT);
}
/** clearSkyLighting EV100 at the default 20.095° sun, computed once at module load. */
const RELEASE_MODEL_EV_AT_DEFAULT = (() => {
  const r = PUERTO_PLATA_CALM_SUNNY;
  return clearSkyLighting(r.sun.elevationApparentDeg, {
    aod550: r.sky.aod550, angstromAlpha: r.sky.angstromAlpha,
    aerosolSingleScatteringAlbedo: r.sky.aerosolSingleScatteringAlbedo,
    ozoneDobson: r.sky.ozoneDobson, pressureHpa: r.atmosphere.pressurePa / 100, groundAlbedo: r.sky.groundAlbedo,
  }).ev100;
})();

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
  private releaseActive = false;
  private releaseLookRequested = false;
  private readonly releaseSunDir = new THREE.Vector3(0, 1, 0);
  private readonly sunRenderDir = new THREE.Vector3(0, 1, 0);
  private releaseDiffuseLux = 1.05;
  private seaSkirt: THREE.Mesh | null = null;
  private colourProfile: DjiColourProfile = "standard";
  private mapGroundAlbedo: number | null = null;
  private releaseSky: THREE.ShaderMaterial | null = null;
  private legacySkyMaterial: THREE.Material | null = null;
  private seaMaterials: THREE.MeshStandardMaterial[] = [];
  private seaWorld: World | null = null;
  /** Cheap change detector for late-streamed chunks: visual child count and descendant count are not
   *  tracked per frame; the visual root child count plus the art/hero arrival is enough because chunks
   *  are direct children of the visual root. */
  private seaScanKey = "";
  private skyEnvironment: SkyEnvironment | null = null;
  private seaEnvMap: THREE.Texture | null = null;
  private seaEnvPending: THREE.Texture | null = null;
  /** Incremented whenever the sky environment is disposed, so a build in flight does not swap in afterwards. */
  private seaEnvGeneration = 0;
  /** Sky-env build state: deferred until after the first rendered frame (simReady), see scheduleSeaEnvironmentBuild. */
  private seaEnvBuilt = false;
  private seaEnvBuilding: Promise<void> | null = null;
  private seaEnvScheduled = false;
  private seaEnvTimer: ReturnType<typeof setTimeout> | null = null;
  private seaEnvDisposed = false;
  private seaEnvMix = 0;
  private seaEnvFadeStartMs: number | null = null;
  private seaEnvKey = "";
  private lastRenderCamera: THREE.Camera | null = null;
  private seaEnvWaiters: (() => void)[] = [];
  private readonly seaSunIrradiance = new THREE.Vector3();
  private savedTone: { mapping: THREE.ToneMapping; exposure: number } | null = null;
  private lastReleaseSimTime = 0;
  private lastReleaseDt = 0;
  private readonly autoExposure = new AutoExposure(
    PUERTO_PLATA_CALM_SUNNY.exposure.defaultEv100,
    // Full-day exposure: the camera can open to the DJI minimum (f/2.8, 1/50 s, ISO 12800).
    // The preset's 11.5 floor is a daytime value and left dawn, dusk and night black.
    DJI_FPV_EV100_MIN,
    PUERTO_PLATA_CALM_SUNNY.exposure.maxEv100,
    PUERTO_PLATA_CALM_SUNNY.exposure.adaptToDarkerS,
    PUERTO_PLATA_CALM_SUNNY.exposure.adaptToBrighterS,
  );
  private sunApparentElevationDeg = 90;
  /** Geometric elevation of the displayed sun direction, degrees. */
  private sunGeometricElevationDeg = 90;
  /** Civil time of day requested, location-local. */
  private timeOfDay: TimeOfDay = { year: 2026, month: 6, day: 21, hour: 12, minute: 0 };
  private readonly timeOfDayListeners = new Set<(time: TimeOfDay) => void>();
  /** UTC offset used by setTimeOfDay, hours. */
  private utcOffsetHours: number = PUERTO_PLATA_CALM_SUNNY.sun.utcOffsetHours;
  /** Wall clock for the reflection debounce and fades; injectable for tests. */
  private nowMs: () => number = () => performance.now();
  private seaEnvPrevMap: THREE.Texture | null = null;
  private seaEnvRecaptureMix = 1;
  private seaEnvRecaptureStartMs: number | null = null;
  private seaEnvRecaptureFrames = 0;
  private seaEnvFadeFrames = 0;
  private seaEnvDirtySinceMs: number | null = null;
  private seaEnvDirtyKey = "";
  private seaEnvLastChangeMs = 0;
  /** Exposure target of the last release lighting update. */
  private releaseEvTarget = PUERTO_PLATA_CALM_SUNNY.exposure.defaultEv100;
  private releaseEv = PUERTO_PLATA_CALM_SUNNY.exposure.defaultEv100;
  private releasePaused = false;
  /** Sky-PMREM environment lighting (scene.environment). See skyEnvLighting.ts. */
  private envLightProbe: PmremIrradianceProbe | null = null;
  private readonly envLightOverrides = new EnvIntensityOverrides();
  /** Global environmentIntensity at full fade, calibrated per capture. */
  private envLightCalibrated = ENV_INTENSITY_FALLBACK;
  /** Fade weight 0..1 of environment lighting (0 = hemisphere fill only). */
  private envLightWeight = 0;
  private envLightFadeStartMs: number | null = null;
  private envLightFadeFrames = 0;
  /** Tier/flag allows environment lighting. */
  private envLightWanted = false;
  /** Compiled and assigned at least once. */
  private envLightActive = false;
  private envLightPreparing: Promise<void> | null = null;
  /** Bridge for a large recapture change: 1 = shown, dips to 0 while the texture swaps. */
  private envLightBridge = 1;
  private envLightBridgePhase: "none" | "out" | "in" = "none";
  private envLightBridgeStartMs = 0;
  private envLightBridgeFrames = 0;
  private envLightPendingSwap: THREE.Texture | null = null;
  private envLightShown: THREE.Texture | null = null;
  private envLightShownUp = new THREE.Vector3();
  private envLightScanKey = "";
  private envLightLastScanMs = -Infinity;
  private envLightHemiBase = 0;
  private readonly envLightHemiSky = new THREE.Color();
  /** Calibration record of the last capture, for QA. */
  envLightCalibration: { upIrradiance: number[]; hemiUpIrradiance: number[]; intensity: number; axes: number[][] } | null = null;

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
    this.stripForeignLights();
  }

  detachWorld(): void {
    this.world = null;
    // World switch: drop the sky environment; the next release world rebuilds it after its first frame.
    this.disposeSkyEnvironment();
    this.seaWorld = null;
  }

  registerMaterials(root: THREE.Object3D): void {
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      // Only real water. A name match on "sea" also caught art-seawall and malecon-seawall
      // (surface "landmark") and tagged them as water, which gave the seawall shore foam.
      const surface = obj.userData.surface;
      const waterMesh =
        surface === "water" ||
        ((surface === undefined || surface === null) && (/^water[-_]/i.test(obj.name) || materials.some((m) => m.name === "water")));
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
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (m && Number.isFinite(hour)) {
      const total = Math.round(Math.min(24, Math.max(0, hour)) * 60);
      this.timeOfDay = {
        year: Number(m[1]), month: Number(m[2]), day: Number(m[3]),
        hour: Math.min(23, Math.floor(total / 60)), minute: total >= 1440 ? 59 : total % 60,
      };
    }
    this.clockUtcOverrideMs = null;
    this.applyClock(date, hour, options, () => localTimeToUtc(date, hour, this.timeZone));
  }

  /**
   * Set the time of day. `time` is civil date and time at the location (Malecón local, AST UTC−4),
   * as { year, month, day, hour, minute } or a Date whose local getters are those wall-clock fields.
   * Recomputes the sun with the NOAA algorithm and refraction already used by setClock, and applies
   * sun direction, sky, lights and exposure together on the next update. The sea's sky reflection is
   * recaptured once after the change settles (debounced, see SEA_ENV_DEBOUNCE_MS) and cross-faded.
   * Any time in the 24 h day is valid. Does not touch physics. Emits onTimeOfDayChanged.
   */
  setTimeOfDay(time: TimeOfDayInput, options?: TimeOfDayOptions): void {
    const next = normalizeTimeOfDay(time);
    const date = `${String(next.year).padStart(4, "0")}-${String(next.month).padStart(2, "0")}-${String(next.day).padStart(2, "0")}`;
    const hour = next.hour + next.minute / 60;
    const changed = !(this.timeOfDay.year === next.year && this.timeOfDay.month === next.month &&
      this.timeOfDay.day === next.day && this.timeOfDay.hour === next.hour && this.timeOfDay.minute === next.minute);
    // F28-4: compute the instant before committing, so a rejected input leaves the state untouched.
    const utcMs = localCivilToUtcMs(next, this.utcOffsetHours);
    if (!Number.isFinite(utcMs)) throw new RangeError("Time of day out of range.");
    this.timeOfDay = next;
    this.clockUtcOverrideMs = utcMs;
    this.applyClock(date, hour, options, () => this.clockUtcOverrideMs!);
    if (changed) for (const listener of this.timeOfDayListeners) listener({ ...next });
  }

  /** The requested time of day (location-local civil fields). */
  getTimeOfDay(): TimeOfDay {
    return { ...this.timeOfDay };
  }

  /** Subscribe to time-of-day changes made through setTimeOfDay. Returns an unsubscribe function. */
  onTimeOfDayChanged(listener: (time: TimeOfDay) => void): () => void {
    this.timeOfDayListeners.add(listener);
    return () => { this.timeOfDayListeners.delete(listener); };
  }

  /** Sun position and exposure currently displayed, for Options readouts, QA and tests. */
  getSunState(): {
    azimuthDeg: number; geometricElevationDeg: number; apparentElevationDeg: number;
    ev100: number; targetEv100: number; directSunLux: number; skyDiffuseLux: number;
    skyEnvironmentCaptures: number;
  } {
    const d = this.releaseSunDir;
    return {
      azimuthDeg: (Math.atan2(d.x, -d.z) * 180 / Math.PI + 360) % 360,
      geometricElevationDeg: this.sunGeometricElevationDeg,
      apparentElevationDeg: this.sunApparentElevationDeg,
      ev100: this.releaseEv,
      targetEv100: this.releaseEvTarget,
      directSunLux: this.sun.intensity,
      skyDiffuseLux: this.hemi.intensity,
      skyEnvironmentCaptures: this.skyEnvironment?.captures ?? 0,
    };
  }

  private applyClock(date: string, hour: number, options: { transitionS?: number } | undefined, toUtc: () => number): void {
    const transitionS = options?.transitionS ?? 0;
    // The release look places the light relative to its target, so the direction is position - target.
    const fromDir = this.sun.position.clone().sub(this.sun.target.position).normalize();
    this.localDate = date;
    this.localHour = hour;
    this.lastSunUpdate = -1;
    if (!(transitionS > 0)) {
      this.sunBlendDurationS = 0;
      this.updateSun();
      return;
    }
    const target = solarPositionForRender(this.location, toUtc()).direction;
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
   * Slice entry point. Keeps the release/slice-1 call from app.ts.
   * The full calm-and-sunny look (sky, sea, aerial perspective, auto exposure) is applied
   * when the active config is puerto-plata-calm-sunny, and also when this is called.
   */
  applyReleaseLook(preset: ReleasePreset): void {
    this.releaseLookRequested = preset.id === PUERTO_PLATA_CALM_SUNNY.id;
    if (this.releaseLookRequested && !this.releaseActive) this.setReleaseLook(true);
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
    const visibility = Math.max(50, config.visual.visibilityM);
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
    // Cross-fade for a sun blend over more than 90 degrees or across the horizon (slice-1 head).
    let crossfadeSun = 1;
    let crossfadeHemi: number | null = null;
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
        crossfadeSun = 0;
      } else if (!this.sunBlendSwapped) {
        const fade = smoothstep01(progress / 0.5);
        this.sun.intensity = this.sunBlendFromIntensity * (1 - fade);
        crossfadeSun = 1 - fade;
      } else {
        const rise = smoothstep01((progress - 0.5) / 0.5);
        this.sun.intensity = targetIntensity * rise;
        crossfadeSun = rise;
      }
      this.hemi.intensity = this.sunBlendFromHemi + (this.sunBlendToHemi - this.sunBlendFromHemi) * progress;
      crossfadeHemi = this.hemi.intensity;
      this.dayFactor = this.sunBlendFromDay + (this.sunBlendToDay - this.sunBlendFromDay) * progress;
      // Legacy dome only: the release sky has no uDay.
      const legacySky = (this.legacySkyMaterial ?? this.sky.material) as THREE.ShaderMaterial;
      if (legacySky.uniforms.uDay) legacySky.uniforms.uDay.value = this.dayFactor;
    }
    this.sun.visible = this.sun.intensity > 0;
    const release = this.releaseLookRequested || config.id === PUERTO_PLATA_CALM_SUNNY.id;
    if (release !== this.releaseActive) this.setReleaseLook(release);
    if (release) {
      this.applyReleaseLighting(light.direct, light.cloud, light.horizon);
      if (crossfadeHemi !== null) {
        this.sun.intensity *= crossfadeSun;
        this.sun.visible = this.sun.intensity > 0;
        // Legacy hemisphere units -> lux, same ratio the release diffuse term uses.
        const l0 = this.releaseDiffuseLux;
        this.hemi.intensity = crossfadeHemi * (l0 / 1.05);
      }
      this.applyEnvLightingToHemisphere();
      // The release path used to return before the precipitation and cloud updates, so the
      // particle buffer kept its full draw range and drew white dots over a dry, calm sky.
      this.updatePrecipCount(precipTarget, preview, simTimeS, paused);
      for (const cloud of this.clouds) {
        const mat = cloud.material as THREE.ShaderMaterial;
        mat.uniforms.uCover!.value = config.visual.cloudCover;
      }
      return;
    }
    const horizon = new THREE.Color().setHSL(0.58, 0.35 * (1 - overcast), 0.62 - 0.12 * overcast);
    if (this.scene.fog instanceof THREE.FogExp2) this.scene.fog.color.copy(horizon);
    if (this.scene.background instanceof THREE.Color) this.scene.background.copy(horizon);
    const skyMat = (this.legacySkyMaterial ?? this.sky.material) as THREE.ShaderMaterial;
    if (skyMat.uniforms.uOvercast) skyMat.uniforms.uOvercast.value = overcast;
    if (skyMat.uniforms.uHorizon) skyMat.uniforms.uHorizon.value.copy(horizon);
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
    this.lastReleaseDt = paused ? 0 : Math.max(0, simTimeS - this.lastReleaseSimTime);
    this.releasePaused = paused;
    this.lastReleaseSimTime = simTimeS;
    this.applyVisual(
      preview ?? model.state.config,
      model.state.wetness,
      model.state.snowDepthM,
      preview !== null,
      simTimeS,
      paused,
      preview ?? model.appliedConfig,
    );
    if (this.releaseActive) {
      if (this.releaseSky) this.releaseSky.uniforms.uCameraAltM!.value = Math.max(0.5, camera.position.y);
      this.followShadowCamera(camera);
      this.placeReleaseSun();
      if (this.seaSkirt) {
        this.seaSkirt.position.set(camera.position.x, seaHorizonSkirtY(this.location.origin.elevationM), camera.position.z);
      }
      for (const m of this.seaMaterials) setCalmSeaTime(m, simTimeS);
      if (this.world && this.world !== this.seaWorld) this.attachReleaseSea();
      else if (this.world) this.refreshStreamedSea();
      this.updateSeaEnvironment();
      this.updateSeaEnvironmentFade();
      this.updateEnvLighting();
      for (const m of this.seaMaterials) setCalmSeaSun(m, this.releaseSunDir, this.seaSunIrradiance);
    }
    this.frameMs = performance.now() - started;
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, fpv: boolean): void {
    try {
      this.renderFrame(renderer, scene, camera, fpv);
    } finally {
      this.afterFrame(camera);
    }
  }

  private renderFrame(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, fpv: boolean): void {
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

  /** Unit vector from the shadow target toward the sun, in render axes (east, up, -north). */
  sunDirection(): { x: number; y: number; z: number } {
    const d = this.sun.position.clone().sub(this.sun.target.position);
    if (d.lengthSq() < 1e-12) d.set(0, 1, 0);
    d.normalize();
    return { x: d.x, y: d.y, z: d.z };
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
    this.seaEnvDisposed = true;
    this.disposeSkyEnvironment();
    this.envLightProbe?.dispose();
    this.envLightProbe = null;
    this.target?.dispose();
    this.lensQuad?.geometry.dispose();
    (this.lensQuad?.material as THREE.Material | undefined)?.dispose();
  }

  private applyQuality(tier: QualityTier): void {
    this.quality = tier;
    this.envLightWanted = envLightingForTier(tier);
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

  /** UTC instant override set by setTimeOfDay (fixed location offset); null = setClock's IANA path. */
  private clockUtcOverrideMs: number | null = null;

  private updateSun(): void {
    const utc = this.clockUtcOverrideMs ?? localTimeToUtc(this.localDate, this.localHour, this.timeZone);
    const { solar, direction } = solarPositionForRender(this.location, utc);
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
    // The legacy dome owns uSunDir/uDay. While the release sky is active, this.sky.material is the
    // release shader, which has neither uniform; writing them threw and stopped the app.
    const skyMat = (this.legacySkyMaterial ?? this.sky.material) as THREE.ShaderMaterial;
    if (skyMat.uniforms.uSunDir) skyMat.uniforms.uSunDir.value.copy(dir);
    if (skyMat.uniforms.uDay) skyMat.uniforms.uDay.value = day;
    this.sunRenderDir.copy(dir);
    // Apparent elevation follows the displayed direction while it slerps (F5-20).
    const geometric = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1)) * 180 / Math.PI;
    this.sunApparentElevationDeg = geometric + (solar.apparentElevationDeg - solar.elevationDeg);
    this.sunGeometricElevationDeg = geometric;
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


  /**
   * Standard is the DJI FPV default and uses Khronos PBR Neutral, which keeps the clear-sky blue
   * saturated. D-Cinelike uses AgX, the flatter curve.
   */
  setColourProfile(profile: DjiColourProfile): void {
    this.colourProfile = profile;
    if (!this.releaseActive) return;
    this.renderer.toneMapping = this.releaseToneMapping();
  }

  private releaseToneMapping(): THREE.ToneMapping {
    return this.colourProfile === "d-cinelike" ? THREE.AgXToneMapping : THREE.NeutralToneMapping;
  }


  /**
   * Directional light direction is target -> position in Three's lighting, i.e. the vector from the
   * target to the light. followShadowCamera moves the target to the camera, so the light must be
   * placed relative to its target, not relative to the world origin.
   */
  private placeReleaseSun(): void {
    const target = this.sun.target.position;
    this.sun.position.copy(target).addScaledVector(this.releaseSunDir, 220);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
  }

  private followShadowCamera(camera: THREE.PerspectiveCamera): void {
    if (!this.sun.castShadow) return;
    const dir = this.sun.position.clone().sub(this.sun.target.position);
    if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
    dir.normalize();
    this.sun.target.position.copy(camera.position);
    this.sun.position.copy(camera.position).addScaledVector(dir, 220);
    this.sun.target.updateMatrixWorld();
    // Single map, tightened around the camera for low-altitude FPV. Medium 1024 over 140 m is ~0.14 m/texel.
    const half = this.quality === "high" ? 90 : 70;
    const cam = this.sun.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 1;
    cam.far = 500;
    cam.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
  }

  private setReleaseLook(active: boolean): void {
    this.releaseActive = active;
    if (active) {
      this.savedTone = { mapping: this.renderer.toneMapping, exposure: this.renderer.toneMappingExposure };
      this.renderer.toneMapping = this.releaseToneMapping();
      // Exposure is not switched here. applyReleaseLook can run before the first update, while the
      // lights are still the legacy ~1.45 / ~1.05 units. Photometric exposure (~5e-5) with those
      // lights is the black-terrain bug. applyReleaseLighting sets the lux lights and the
      // photometric exposure together.
      if (!this.releaseSky) this.releaseSky = createReleaseSkyMaterial();
      if (!this.legacySkyMaterial) this.legacySkyMaterial = this.sky.material as THREE.Material;
      this.sky.material = this.releaseSky;
      this.scene.fog = new THREE.FogExp2(0xc5d7e8, 1.9776 / PUERTO_PLATA_CALM_SUNNY.sky.visibilityM);
      this.attachReleaseSea();
      this.applyReleaseAerial();
    } else {
      if (this.savedTone) {
        this.renderer.toneMapping = this.savedTone.mapping;
        this.renderer.toneMappingExposure = this.savedTone.exposure;
        this.savedTone = null;
      }
      if (this.legacySkyMaterial) this.sky.material = this.legacySkyMaterial;
      if (this.seaSkirt) this.seaSkirt.visible = false;
    }
  }

  private attachReleaseSea(): void {
    if (!this.world) return;
    this.seaWorld = this.world;
    const sampler = waterDepthSampler(this.world);
    this.seaMaterials = applyCalmSea(this.world.getRoot(), {}, sampler);
    const table = materialTableFromWorld(this.world);
    applyMapMaterialAlbedos(this.world.getRoot(), table, this.world);
    // Only a table supplied by the world changes the ground albedo used for lighting. The module
    // MATERIAL_TABLE averages in snow and water, which would shift the sky and bounce lighting.
    const w = this.world as unknown as { getMaterialTable?: unknown; materialTable?: unknown };
    this.mapGroundAlbedo = typeof w.getMaterialTable === "function" || w.materialTable ? meanTableAlbedo(table) : null;
    if (!this.seaSkirt) {
      this.seaSkirt = createSeaHorizonSkirt(40000, this.location.origin.elevationM);
      this.scene.add(this.seaSkirt);
    }
    // The skirt lives on the scene, not the world root, so applyCalmSea never sees it.
    // attachReleaseSea replaces seaMaterials, so the skirt has to be put back on every attach.
    // Otherwise a world switch leaves the recreated water set with the env map and the skirt without it.
    this.includeSeaMaterial(this.seaSkirt.material as THREE.MeshStandardMaterial);
    this.seaSkirt.visible = true;
    if (this.releaseSky) applyAerialPerspective(this.seaSkirt.material as THREE.Material, this.releaseSky.uniforms);
    this.seaScanKey = this.streamKey();
    this.applySeaEnvironment();
  }

  /** Keep a calm-sea material in the set that receives the env map, mix and previous-capture uniforms. */
  private includeSeaMaterial(material: THREE.MeshStandardMaterial): void {
    if (!this.seaMaterials.includes(material)) this.seaMaterials.push(material);
  }

  /**
   * Preload hook for the menu preload (FPV Developer, PR #21): builds the sky environment ahead of
   * time. Safe to call before the world or the release look exist; it then resolves once the
   * deferred build after the first frame has finished.
   */
  getPreloadTasks(): { id: string; run: () => Promise<void> }[] {
    return [{ id: "sky-env", run: () => this.preloadSkyEnvironment() }];
  }

  private preloadSkyEnvironment(): Promise<void> {
    if (this.seaEnvBuilt || this.seaEnvDisposed) return Promise.resolve();
    if (this.releaseActive && this.releaseSky && this.canCaptureSkyEnvironment()) {
      return this.buildSeaEnvironment();
    }
    return new Promise<void>((resolve) => this.seaEnvWaiters.push(resolve));
  }

  private canCaptureSkyEnvironment(): boolean {
    return typeof this.renderer.getRenderTarget === "function" && typeof document !== "undefined";
  }

  /** Cross-fade duration of the sky reflection after the capture, in ms. */

  /**
   * Called after each rendered frame. The first frame sets simReady, so the sky environment
   * capture (PMREM shader compiles plus the cube and blur passes) starts after it, in a timer task.
   */
  private afterFrame(camera: THREE.Camera): void {
    this.lastRenderCamera = camera;
    if (this.seaEnvScheduled || this.seaEnvBuilt || this.seaEnvDisposed) return;
    if (!this.releaseActive || !this.releaseSky) return;
    this.seaEnvScheduled = true;
    this.seaEnvTimer = setTimeout(() => {
      this.seaEnvTimer = null;
      if (this.seaEnvDisposed || this.seaEnvBuilt) return;
      void this.buildSeaEnvironment();
    }, 0);
  }

  private buildSeaEnvironment(): Promise<void> {
    if (this.seaEnvBuilding) return this.seaEnvBuilding;
    if (this.seaEnvBuilt || this.seaEnvDisposed) return Promise.resolve();
    this.seaEnvBuilding = this.runSeaEnvironmentBuild().finally(() => {
      this.seaEnvBuilding = null;
    });
    return this.seaEnvBuilding;
  }

  private async runSeaEnvironmentBuild(): Promise<void> {
    if (!this.releaseSky || !this.canCaptureSkyEnvironment()) return;
    const generation = this.seaEnvGeneration;
    performance.mark?.("sky-env:build-start");
    if (!this.skyEnvironment) this.skyEnvironment = new SkyEnvironment(this.renderer);
    const key = this.skyEnvironmentKey();
    const tex = this.skyEnvironment.update(this.releaseSky, key);
    this.seaEnvKey = key;
    if (!tex) return;
    // Compile the env-map sea variants (and finish the PMREM programs) off the draw path.
    this.seaEnvPending = tex;
    await this.compileSeaPrograms();
    this.seaEnvPending = null;
    if (this.seaEnvDisposed || generation !== this.seaEnvGeneration) return;
    this.seaEnvMap = tex;
    this.skyEnvironment?.releasePrevious();
    this.seaEnvPrevMap = null;
    this.seaEnvBuilt = true;
    // Swap in at mix 0: the env-map program with mix 0 equals the fallback look, then fade to 1.
    this.seaEnvMix = 0;
    this.applySeaEnvironment();
    this.seaEnvFadeStartMs = performance.now();
    performance.mark?.("sky-env:swap");
    performance.mark?.("sky-env:ready");
    this.resolveSeaEnvWaiters();
  }

  private resolveSeaEnvWaiters(): void {
    const waiters = this.seaEnvWaiters;
    this.seaEnvWaiters = [];
    for (const w of waiters) w();
  }

  /**
   * Compile the sea programs with KHR_parallel_shader_compile when available. A proxy mesh shares
   * the sea materials, so the programs are the ones the visible sea uses.
   */
  private async compileSeaPrograms(): Promise<void> {
    const renderer = this.renderer as THREE.WebGLRenderer & {
      compileAsync?: (scene: THREE.Object3D, camera: THREE.Camera, targetScene?: THREE.Scene | null) => Promise<unknown>;
    };
    const camera = this.lastRenderCamera;
    if (!camera || this.seaMaterials.length === 0) return;
    const holder = new THREE.Scene();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, 1], 3));
    geometry.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
    geometry.setAttribute("waterDepthM", new THREE.Float32BufferAttribute([10, 10, 10], 1));
    // Clones carry the env map, so the env-map variants compile here while the visible sea keeps
    // drawing the no-envMap program. Material.clone() drops onBeforeCompile, so copy it and the key.
    const clones: THREE.MeshStandardMaterial[] = [];
    const meshes = this.seaMaterials.map((m) => {
      const clone = m.clone();
      clone.onBeforeCompile = m.onBeforeCompile;
      clone.customProgramCacheKey = m.customProgramCacheKey;
      clone.envMap = this.seaEnvPending;
      clones.push(clone);
      const mesh = new THREE.Mesh(geometry, clone);
      mesh.frustumCulled = false;
      holder.add(mesh);
      return mesh;
    });
    try {
      if (typeof renderer.compileAsync === "function") await renderer.compileAsync(holder, camera, this.scene);
      else if (typeof renderer.compile === "function") renderer.compile(holder, camera, this.scene);
    } catch {
      // Compilation is an optimisation; the draw will compile if needed.
    } finally {
      for (const mesh of meshes) holder.remove(mesh);
      for (const clone of clones) clone.dispose();
      geometry.dispose();
    }
  }

  private skyEnvironmentKey(): string {
    const d = this.releaseSunDir;
    const ill = this.releaseSky!.uniforms.uSunIlluminance!.value as THREE.Vector3;
    return [d.x.toFixed(4), d.y.toFixed(4), d.z.toFixed(4), ill.x.toFixed(0), ill.y.toFixed(0), ill.z.toFixed(0),
      // F28-1: the low-sun sky scale changes the captured radiance; follow exposure adaptation too.
      (this.releaseSky!.uniforms.uSkyRadianceScale!.value as number).toFixed(4)].join(",");
  }

  /** Advance the reflection cross-fade. Wall-clock based, independent of the physics step. */
  private updateSeaEnvironmentFade(): void {
    if (this.seaEnvFadeStartMs !== null) {
      this.seaEnvFadeFrames += 1;
      const mix = reflectionFadeProgress(this.nowMs() - this.seaEnvFadeStartMs, this.seaEnvFadeFrames);
      this.seaEnvMix = mix;
      for (const m of this.seaMaterials) setCalmSeaEnvironmentMix(m, mix);
      if (mix >= 1) this.seaEnvFadeStartMs = null;
    }
    if (this.seaEnvRecaptureStartMs !== null) {
      this.seaEnvRecaptureFrames += 1;
      const p = reflectionFadeProgress(this.nowMs() - this.seaEnvRecaptureStartMs, this.seaEnvRecaptureFrames);
      // Weight of the previous capture.
      this.seaEnvRecaptureMix = 1 - p;
      for (const m of this.seaMaterials) setCalmSeaPreviousEnvironment(m, this.seaEnvPrevMap, this.seaEnvRecaptureMix);
      if (p >= 1) this.finishSeaEnvironmentCrossfade();
    }
  }

  private finishSeaEnvironmentCrossfade(): void {
    this.seaEnvRecaptureStartMs = null;
    this.seaEnvRecaptureMix = 0;
    this.seaEnvPrevMap = null;
    for (const m of this.seaMaterials) setCalmSeaPreviousEnvironment(m, null, 0);
    this.skyEnvironment?.releasePrevious();
  }

  /** Quiet time after the last sun/sky change before the deferred recapture, ms. */
  private static readonly SEA_ENV_SETTLE_MS = 250;


  /**
   * Sky-PMREM environment lighting. Runs once per update after the sea environment update.
   * Before the deferred capture, and on tiers without envLighting, scene.environment stays unset
   * and the hemisphere fill is exactly the release value.
   */
  private updateEnvLighting(): void {
    const tex = this.seaEnvBuilt ? this.seaEnvMap : null;
    if (!tex || !this.envLightWanted || !this.releaseActive) {
      if (this.envLightActive || this.scene.environment) this.disableEnvLighting();
      return;
    }
    if (!this.envLightActive) {
      if (!this.envLightPreparing) {
        this.envLightPreparing = this.prepareEnvLighting(tex).finally(() => { this.envLightPreparing = null; });
      }
      return;
    }
    // Recapture: the sea environment swapped to a new capture.
    if (tex !== this.envLightShown && this.envLightBridgePhase === "none") this.onEnvLightingRecapture(tex);
    this.advanceEnvLightingFades();
    this.applyEnvLightingIntensities();
    this.refreshEnvIntensityOverrides();
  }

  private async prepareEnvLighting(tex: THREE.Texture): Promise<void> {
    const generation = this.seaEnvGeneration;
    this.calibrateEnvLighting(tex);
    // Compile the environment-map variants of the visible PBR materials off the draw path.
    await this.compileEnvLightingPrograms(tex);
    if (this.seaEnvDisposed || generation !== this.seaEnvGeneration || !this.envLightWanted) return;
    if (!this.seaEnvBuilt || this.seaEnvMap !== tex) return; // recaptured meanwhile; retried next update
    this.scene.environment = tex;
    this.scene.environmentIntensity = 0;
    this.envLightShown = tex;
    this.envLightActive = true;
    this.envLightWeight = 0;
    this.envLightFadeStartMs = this.nowMs();
    this.envLightFadeFrames = 0;
    this.envLightScanKey = "";
    performance.mark?.("env-light:swap");
  }

  private calibrateEnvLighting(tex: THREE.Texture): void {
    if (!this.envLightProbe) this.envLightProbe = new PmremIrradianceProbe();
    const axes = this.envLightProbe.measure(this.renderer, tex);
    // Hemisphere irradiance on an upward face: skyColour * intensity (release value, before reduction).
    const hi = this.envLightHemiBase > 0 ? this.envLightHemiBase : this.hemi.intensity;
    const sky = this.envLightHemiBase > 0 ? this.envLightHemiSky : this.hemi.color;
    const hemiUp = new THREE.Vector3(sky.r, sky.g, sky.b).multiplyScalar(hi);
    if (!axes) {
      this.envLightCalibrated = ENV_INTENSITY_FALLBACK;
      return;
    }
    const up = axes[2]!;
    const lu = luminance(up);
    this.envLightCalibrated = lu > 1e-9 ? luminance(hemiUp) / lu : ENV_INTENSITY_FALLBACK;
    this.envLightShownUp.copy(up).multiplyScalar(this.envLightCalibrated);
    this.envLightCalibration = {
      upIrradiance: up.toArray(), hemiUpIrradiance: hemiUp.toArray(), intensity: this.envLightCalibrated,
      axes: axes.map((v) => v.toArray()),
    };
  }

  private isSeaMaterial(m: THREE.Material): boolean {
    return !!m.userData?.calmSeaUniforms || m.userData?.surface === "water"
      || (this.seaMaterials as THREE.Material[]).includes(m);
  }

  private envLightingCandidates(): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    const seen = new Set<THREE.Material>();
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const lit = mats.filter((m) => m && ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial
        || (m as THREE.MeshLambertMaterial).isMeshLambertMaterial || (m as THREE.MeshPhongMaterial).isMeshPhongMaterial)
        && !this.isSeaMaterial(m));
      if (lit.length === 0 || lit.every((m) => seen.has(m))) return;
      for (const m of lit) seen.add(m);
      meshes.push(mesh);
    });
    return meshes;
  }

  private async compileEnvLightingPrograms(tex: THREE.Texture): Promise<void> {
    const renderer = this.renderer as THREE.WebGLRenderer & {
      compileAsync?: (scene: THREE.Object3D, camera: THREE.Camera, targetScene?: THREE.Scene | null) => Promise<unknown>;
    };
    const camera = this.lastRenderCamera;
    if (!camera) return;
    // A proxy scene carries the environment, so the env variants compile while the visible scene
    // still has no scene.environment and keeps drawing the hemisphere-lit programs.
    const holder = new THREE.Scene();
    holder.environment = tex;
    holder.environmentIntensity = 0;
    holder.add(this.hemi.clone(), this.sun.clone());
    for (const mesh of this.envLightingCandidates()) {
      const proxy = new THREE.Mesh(mesh.geometry, mesh.material);
      proxy.frustumCulled = false;
      holder.add(proxy);
    }
    try {
      if (typeof renderer.compileAsync === "function") await renderer.compileAsync(holder, camera, holder);
      else if (typeof renderer.compile === "function") renderer.compile(holder, camera, holder);
    } catch {
      // Compilation is an optimisation; the draw will compile if needed.
    } finally {
      holder.clear();
    }
  }

  private onEnvLightingRecapture(tex: THREE.Texture): void {
    const prevUp = this.envLightShownUp.clone();
    this.calibrateEnvLighting(tex);
    const a = luminance(prevUp);
    const b = luminance(this.envLightShownUp);
    const rel = a > 1e-9 ? Math.abs(b - a) / a : 1;
    if (rel <= ENV_RECAPTURE_BRIDGE_THRESHOLD || this.envLightWeight < 1) {
      // Small change (debounced time-of-day step): swap directly; same texture type and size, no recompile.
      this.scene.environment = tex;
      this.envLightShown = tex;
      this.envLightScanKey = "";
      return;
    }
    // Large change: dip the environment intensity to 0 while the hemisphere fill returns, swap, fade back.
    this.envLightPendingSwap = tex;
    this.envLightBridgePhase = "out";
    this.envLightBridgeStartMs = this.nowMs();
    this.envLightBridgeFrames = 0;
  }

  private advanceEnvLightingFades(): void {
    if (this.envLightFadeStartMs !== null) {
      this.envLightFadeFrames += 1;
      this.envLightWeight = reflectionFadeProgress(this.nowMs() - this.envLightFadeStartMs, this.envLightFadeFrames);
      if (this.envLightWeight >= 1) this.envLightFadeStartMs = null;
    }
    if (this.envLightBridgePhase !== "none") {
      this.envLightBridgeFrames += 1;
      const p = reflectionFadeProgress(this.nowMs() - this.envLightBridgeStartMs, this.envLightBridgeFrames);
      if (this.envLightBridgePhase === "out") {
        this.envLightBridge = 1 - p;
        if (p >= 1) {
          if (this.envLightPendingSwap) {
            this.scene.environment = this.envLightPendingSwap;
            this.envLightShown = this.envLightPendingSwap;
            this.envLightPendingSwap = null;
            this.envLightScanKey = "";
          }
          this.envLightBridgePhase = "in";
          this.envLightBridgeStartMs = this.nowMs();
          this.envLightBridgeFrames = 0;
        }
      } else {
        this.envLightBridge = p;
        if (p >= 1) this.envLightBridgePhase = "none";
      }
    }
  }

  private envLightLevel(): number {
    return this.envLightActive ? this.envLightWeight * this.envLightBridge : 0;
  }

  private applyEnvLightingIntensities(): void {
    if (!this.envLightActive) return;
    this.scene.environmentIntensity = this.envLightCalibrated * this.envLightLevel();
    this.applySeaSkyDiffuse();
    // Scaled materials follow the faded global intensity.
    if (this.envLightOverrides.size > 0) {
      const env = this.envLightShown;
      const intensity = this.scene.environmentIntensity;
      for (const m of this.envLightScaledList()) this.envLightOverrides.apply(m, env, intensity, (x) => this.isSeaMaterial(x));
    }
  }

  private envLightScaled: THREE.Material[] = [];
  private envLightScaledList(): THREE.Material[] {
    return this.envLightScaled;
  }

  /**
   * Reduce the hemisphere fill as environment lighting comes in: its sky colour fades to black,
   * leaving only the ground-bounce half of the hemisphere. Called at the end of the release lighting update,
   * after the hemisphere has its full release values.
   */
  private applyEnvLightingToHemisphere(): void {
    this.envLightHemiBase = this.hemi.intensity;
    this.envLightHemiSky.copy(this.hemi.color);
    const w = this.envLightLevel();
    if (w <= 0) return;
    // Sky colour -> black: an upward face then gets nothing from the hemisphere (the env supplies
    // the sky), a downward face keeps groundColour x intensity (ground bounce), a vertical face half.
    this.hemi.color.multiplyScalar(1 - w);
  }

  private refreshEnvIntensityOverrides(): void {
    const now = this.nowMs();
    const key = this.streamKey();
    if (key === this.envLightScanKey && now - this.envLightLastScanMs < 1000) return;
    this.envLightScanKey = key;
    this.envLightLastScanMs = now;
    const env = this.envLightActive ? this.envLightShown : null;
    const intensity = this.scene.environmentIntensity;
    const scaled: THREE.Material[] = [];
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (!m) continue;
        this.envLightOverrides.apply(m, env, intensity, (x) => this.isSeaMaterial(x));
        if (env && !this.isSeaMaterial(m) && (m as THREE.MeshStandardMaterial).envMap === env) scaled.push(m);
      }
    });
    this.envLightScaled = scaled;
  }

  /**
   * The sea keeps its own envMap and drops the PMREM diffuse irradiance, relying on the hemisphere
   * sky fill. When environment lighting fades that fill out, give the sea back the PMREM diffuse,
   * scaled like scene.environmentIntensity, so the water keeps its sky fill.
   */
  private applySeaSkyDiffuse(): void {
    const scale = this.envLightActive ? this.envLightCalibrated * this.envLightLevel() : 0;
    for (const m of this.seaMaterials) setCalmSeaSkyDiffuse(m, scale);
    const skirt = this.seaSkirt?.material as THREE.Material | undefined;
    if (skirt) setCalmSeaSkyDiffuse(skirt, scale);
  }

  private disableEnvLighting(): void {
    if (this.scene.environment) this.scene.environment = null;
    this.applySeaSkyDiffuse();
    this.scene.environmentIntensity = 1;
    this.envLightOverrides.restoreAll();
    this.envLightScaled = [];
    this.envLightActive = false;
    this.envLightWeight = 0;
    this.envLightFadeStartMs = null;
    this.envLightBridge = 1;
    this.envLightBridgePhase = "none";
    this.envLightPendingSwap = null;
    this.envLightShown = null;
  }

  private disposeSkyEnvironment(): void {
    this.disableEnvLighting();
    if (this.seaEnvTimer !== null) clearTimeout(this.seaEnvTimer);
    this.seaEnvTimer = null;
    for (const m of this.seaMaterials) {
      if (m.envMap) {
        m.envMap = null;
        m.needsUpdate = true;
      }
    }
    const skirtMat = this.seaSkirt?.material as THREE.MeshStandardMaterial | undefined;
    if (skirtMat) {
      if (skirtMat.envMap) {
        skirtMat.envMap = null;
        skirtMat.needsUpdate = true;
      }
      setCalmSeaEnvironmentMix(skirtMat, 0);
      setCalmSeaPreviousEnvironment(skirtMat, null, 0);
    }
    this.skyEnvironment?.dispose();
    this.skyEnvironment = null;
    this.seaEnvMap = null;
    this.seaEnvPrevMap = null;
    this.seaEnvRecaptureStartMs = null;
    this.seaEnvDirtySinceMs = null;
    this.seaEnvBuilt = false;
    for (const m of this.seaMaterials) setCalmSeaPreviousEnvironment(m, null, 0);
    this.seaEnvScheduled = false;
    this.seaEnvMix = 0;
    this.seaEnvFadeStartMs = null;
    this.seaEnvGeneration += 1;
    this.resolveSeaEnvWaiters();
  }

  /**
   * Cheap signature of the streamed world: direct child counts of the root and its groups.
   * Streamed chunks and the Malecón art are added as children, so a new chunk changes the key.
   * No traversal.
   */
  private streamKey(): string {
    if (!this.world) return "";
    const root = this.world.getRoot();
    let key = `${root.children.length}`;
    for (const child of root.children) key += `,${child.children.length}`;
    return key;
  }

  /** Apply the calm-sea material to water chunks that streamed in after the look was attached. */
  private refreshStreamedSea(): void {
    if (!this.world) return;
    const key = this.streamKey();
    if (key === this.seaScanKey) return;
    this.seaScanKey = key;
    const root = this.world.getRoot();
    const added = applyCalmSea(root, {}, waterDepthSampler(this.world));
    if (added.length > 0) {
      this.seaMaterials.push(...added);
      if (this.releaseSky) for (const m of added) applyAerialPerspective(m, this.releaseSky.uniforms);
    }
    if (this.seaSkirt) this.includeSeaMaterial(this.seaSkirt.material as THREE.MeshStandardMaterial);
    const table = materialTableFromWorld(this.world);
    applyMapMaterialAlbedos(root, table, this.world);
    this.applySeaEnvironment();
  }

  /**
   * PERF cost item: renders the release sky into a PMREM when the sun or sky illuminance changes.
   * Assigned as envMap on the calm-sea materials only; scene.environment stays unset so terrain
   * lighting is unchanged.
   */
  /**
   * Before the deferred build, the sea has no envMap (fallback look).
   * After it, re-render the PMREM when the sun or sky illuminance changes. Assigned as envMap on
   * the calm-sea materials only; scene.environment stays unset so terrain lighting is unchanged.
   */
  private updateSeaEnvironment(): void {
    if (!this.releaseSky || !this.seaEnvBuilt || !this.skyEnvironment) return;
    if (!this.canCaptureSkyEnvironment()) return;
    const key = this.skyEnvironmentKey();
    const now = this.nowMs();
    if (key === this.seaEnvKey && this.skyEnvironment.texture) {
      this.seaEnvDirtySinceMs = null;
      return;
    }
    // Trailing debounce: dragging the time slider or a sun blend changes the key every frame.
    // Recapture only once the value has stayed unchanged for SEA_ENV_SETTLE_MS, never while it is
    // still changing. Each recapture cross-fades from the previous capture.
    if (this.seaEnvDirtySinceMs === null || key !== this.seaEnvDirtyKey) {
      this.seaEnvDirtySinceMs = now;
      this.seaEnvDirtyKey = key;
      this.seaEnvLastChangeMs = now;
    }
    if (now - this.seaEnvLastChangeMs < EnvironmentRenderer.SEA_ENV_SETTLE_MS) return;
    this.seaEnvDirtySinceMs = null;
    const before = this.skyEnvironment.captures;
    const hadMap = this.seaEnvMap;
    const tex = this.skyEnvironment.update(this.releaseSky, key);
    this.seaEnvKey = key;
    if (tex !== this.seaEnvMap || this.skyEnvironment.captures !== before) {
      this.seaEnvMap = tex;
      const prev = this.skyEnvironment.previousTexture;
      if (hadMap && prev && prev !== tex && this.seaEnvMix >= 1) {
        // Cross-fade from whatever is currently shown. If a fade is running, the older previous is
        // dropped by SkyEnvironment; start from the capture that was current.
        this.seaEnvPrevMap = prev;
        this.seaEnvRecaptureMix = 1;
        this.seaEnvRecaptureStartMs = now;
        this.seaEnvRecaptureFrames = 0;
      } else {
        this.skyEnvironment.releasePrevious();
      }
      this.applySeaEnvironment();
    }
  }

  private applySeaEnvironment(): void {
    // Before the deferred build the sea has no envMap at all, so the first frames compile and draw
    // the plain sea program (fallback look) and none of the PMREM programs.
    const env = this.seaEnvBuilt ? this.seaEnvMap : null;
    for (const m of this.seaMaterials) {
      setCalmSeaEnvironment(m, env);
      setCalmSeaEnvironmentMix(m, this.seaEnvBuilt ? this.seaEnvMix : 0);
      const prev = this.seaEnvRecaptureStartMs !== null ? this.seaEnvPrevMap : null;
      setCalmSeaPreviousEnvironment(m, prev ?? env, prev ? this.seaEnvRecaptureMix : 0);
    }  this.applySeaSkyDiffuse();
  }

  private applyReleaseAerial(): void {
    if (!this.releaseSky || !this.world) return;
    const shared = this.releaseSky.uniforms;
    this.world.getRoot().traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        applyAerialPerspective(m, shared);
      }
    });
  }

  /**
   * Physical sun and sky for the release preset. Direct sun keeps the QA cloud and horizon
   * factor lightingFactors(...).direct; the hemisphere keeps the QA diffuse term, rescaled
   * from the legacy 1.45 sun units to lux.
   */
  /**
   * Low sun, twilight and night: the daylight model gives no diffuse below the horizon and only
   * ~50 lx at +0.5°. Blend the diffuse horizontal illuminance toward the twilight curve between
   * geometric +3° and −1°, and follow the twilight curve below. Daylight at +3° and above, including
   * the 09:00 default, is unchanged.
   */
  private withTwilight(
    l: ReturnType<typeof clearSkyLighting>, inputs: ClearSkyInputs,
  ): ReturnType<typeof clearSkyLighting> & { daylightDiffuseLux: number } {
    const g = this.sunGeometricElevationDeg;
    if (g >= 3) return { ...l, daylightDiffuseLux: l.diffuseHorizontalLux };
    const twilight = twilightDiffuseLux(g);
    let diffuse: number;
    let daylight: number;
    if (g >= -1) {
      // Daylight diffuse evaluated at the same elevation; below 0 the model is ~0.
      daylight = l.diffuseHorizontalLux;
      const w = Math.min(1, Math.max(0, (3 - g) / 4)); // 0 at +3°, 1 at −1°
      const ws = w * w * (3 - 2 * w);
      diffuse = daylight * (1 - ws) + Math.max(daylight, twilight) * ws;
    } else {
      daylight = 0;
      diffuse = twilight;
    }
    // Twilight sky is blue (ozone Chappuis absorption); use the model's +3° sky chromaticity
    // when the diffuse spectrum is empty.
    let sky = l.skyColourLinear;
    if (l.diffuseHorizontalLux < 1) sky = clearSkyLighting(3, inputs).skyColourLinear;
    const directHorizontal = l.directHorizontalLux * directSunBelowHorizonFactor(g);
    const global = directHorizontal + diffuse;
    const ev100 = global > 0 ? Math.log2(0.18 * global / Math.PI * 100 / 12.5) : -Infinity;
    return {
      ...l,
      diffuseHorizontalLux: diffuse,
      globalHorizontalLux: global,
      skyColourLinear: sky,
      ev100,
      daylightDiffuseLux: daylight,
    };
  }

  private applyReleaseLighting(direct: number, cloud: number, horizon: number): void {
    const r = PUERTO_PLATA_CALM_SUNNY;
    const inputs: ClearSkyInputs = {
      aod550: r.sky.aod550,
      angstromAlpha: r.sky.angstromAlpha,
      aerosolSingleScatteringAlbedo: r.sky.aerosolSingleScatteringAlbedo,
      ozoneDobson: r.sky.ozoneDobson,
      pressureHpa: r.atmosphere.pressurePa / 100,
      groundAlbedo: this.mapGroundAlbedo ?? r.sky.groundAlbedo,
    };
    const model = clearSkyLighting(this.sunApparentElevationDeg, inputs);
    const l = this.withTwilight(model, inputs);
    const sun = l.sunColourLinear;
    const skyC = l.skyColourLinear;
    this.sun.color.setRGB(sun[0], sun[1], sun[2], THREE.LinearSRGBColorSpace);
    // Direct sun ends when the upper limb sets (geometric −0.833°); the legacy horizon factor
    // only reached 0 at −4°, which lit surfaces from below after sunset.
    const belowHorizon = directSunBelowHorizonFactor(this.sunGeometricElevationDeg);
    this.sun.intensity = l.directNormalLux * direct * belowHorizon;
    this.sun.visible = this.sun.intensity > 0;
    this.hemi.color.setRGB(skyC[0], skyC[1], skyC[2], THREE.LinearSRGBColorSpace);
    // Ground bounce. Three's hemisphere mixes toward groundColor as the normal turns down, and
    // groundColor is scaled by the light intensity (the sky diffuse). Scale it so a downward
    // face receives albedo × global horizontal illuminance, the reflected ground irradiance.
    const a = this.mapGroundAlbedo ?? r.sky.groundAlbedo;
    const bounce = l.diffuseHorizontalLux > 1 ? l.globalHorizontalLux / l.diffuseHorizontalLux : 1;
    this.hemi.groundColor.setRGB(a * bounce, a * 0.95 * bounce, a * 0.85 * bounce, THREE.LinearSRGBColorSpace);
    const horizontal = Math.max(0, Math.sin(this.sunElevationDeg * Math.PI / 180));
    const diffused = 1.45 * (1 - cloud) *
      Math.min(0.35 * horizontal + 0.15 * this.dayFactor, 0.5 * horizon * horizontal);
    // Twilight skylight already fades with the sun; the legacy horizon factor (0 at −4°) would
    // remove it. Apply that factor only to the daylight part.
    const daylightDiffuse = Math.min(l.diffuseHorizontalLux, l.daylightDiffuseLux);
    const twilightOnly = l.diffuseHorizontalLux - daylightDiffuse;
    this.hemi.intensity = daylightDiffuse * horizon + twilightOnly + diffused * (l.directNormalLux / 1.45) * 0.1;
    this.releaseDiffuseLux = Math.max(1, l.diffuseHorizontalLux);
    // Apparent sun direction for the sky and disc.
    // Follow the direction updateSun() displays, including an in-progress slerp or cross-fade swap.
    const direction = this.sunRenderDir.lengthSq() > 1e-8
      ? this.sunRenderDir
      : new THREE.Vector3(0, 1, 0);
    const az = Math.atan2(direction.x, -direction.z);
    const e = this.sunApparentElevationDeg * Math.PI / 180;
    const dir = new THREE.Vector3(Math.cos(e) * Math.sin(az), Math.sin(e), -Math.cos(e) * Math.cos(az));
    if (this.releaseSky) {
      this.releaseSky.uniforms.uMsTwilight!.value = twilightSkyScale(this.sunGeometricElevationDeg);
      // F28-3: hide the sun disc once the upper limb has set (geometric -0.833 deg).
      this.releaseSky.uniforms.uSunDiscVisibility!.value = directSunBelowHorizonFactor(this.sunGeometricElevationDeg);
      (this.releaseSky.uniforms.uSunDir!.value as THREE.Vector3).copy(dir);
      // The sky shader integrates atmospheric extinction itself. Using the ground-level direct
      // sun colour here would apply the morning reddening twice and wash out the blue sky.
      const top = 128000;
      (this.releaseSky.uniforms.uSunIlluminance!.value as THREE.Vector3).set(top, top, top);
    }
    this.releaseSunDir.copy(dir);
    this.seaSunIrradiance.set(sun[0], sun[1], sun[2]).multiplyScalar(l.directNormalLux * direct * belowHorizon);
    this.placeReleaseSun();
    const metered = clearSkyEv(l.ev100, r.exposure.defaultEv100);
    const target = clampSceneEvToDjiFpv(Number.isFinite(metered) ? metered : DJI_FPV_EV100_MIN);
    this.releaseEvTarget = target;
    // Paused (menus, QA captures): snap, so the exposure always matches the selected time.
    const ev = clampSceneEvToDjiFpv(this.autoExposure.update(target, this.releasePaused ? Number.POSITIVE_INFINITY : this.lastReleaseDt));
    // Neutral renders mid-tones darker than AgX; compensate so sunlit ground keeps its luminance.
    const compEv = this.colourProfile === "d-cinelike" ? 0 : RELEASE_EXPOSURE_COMP_EV;
    this.releaseEv = ev;
    this.renderer.toneMappingExposure = toneMappingExposureForEv100(ev) * Math.pow(2, compEv);
    // F28-1: keep the sky radiance in step with the exposure that follows the falling ground lux.
    if (this.releaseSky) this.releaseSky.uniforms.uSkyRadianceScale!.value = lowSunSkyRadianceScale(ev);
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


function waterDepthSampler(world: World): WaterDepthSampler | null {
  const candidate = world as World & { getWaterDepth?: (north: number, east: number) => number | null };
  return typeof candidate.getWaterDepth === "function" ? (n, e) => candidate.getWaterDepth!(n, e) : null;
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
