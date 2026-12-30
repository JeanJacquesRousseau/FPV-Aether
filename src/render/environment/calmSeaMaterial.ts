import * as THREE from "three";
import { PUERTO_PLATA_CALM_SUNNY } from "../../environment/releasePreset";
import { deepWaterWavelengthM } from "../../environment/seaLook";

/**
 * Calm tropical sea for the Puerto Plata release. Drop-in replacement for the flat water
 * MeshStandardMaterial: call applyCalmSea(waterMesh) once per water mesh.
 * Needs a depth texture: pass water depth in metres through the attribute `waterDepthM`
 * (FPV Maps). Without it the shader falls back to deep-water colour.
 * Lighting stays with the scene lights. The sky is reflected from a PMREM of the release sky
 * (see skyEnvironment.ts) assigned as envMap on this material only, weighted by Schlick Fresnel
 * with F0 = 0.02. Sun glitter is a Cox-Munk slope-statistics lobe for the preset wind.
 */
export interface CalmSeaOptions {
  readonly swellHeightM?: number;
  readonly swellPeriodS?: number;
  readonly swellFromDeg?: number;
}

const SEA_PARS = /* glsl */ `
attribute float waterDepthM;
varying float vWaterDepthM;
varying vec3 vSeaWorld;
uniform float uSeaTime;
uniform float uSwellAmp;
uniform float uSwellK;
uniform vec2 uSwellDir;
`;

export function createCalmSeaMaterial(options: CalmSeaOptions = {}, isWater = true): THREE.MeshStandardMaterial {
  const sea = PUERTO_PLATA_CALM_SUNNY.sea;
  const hs = options.swellHeightM ?? sea.swellSignificantHeightM;
  const period = options.swellPeriodS ?? sea.swellPeakPeriodS;
  const from = (options.swellFromDeg ?? sea.swellFromDeg) * Math.PI / 180;
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color().setRGB(sea.deepColourLinear[0], sea.deepColourLinear[1], sea.deepColourLinear[2], THREE.LinearSRGBColorSpace),
    roughness: sea.roughness,
    metalness: 0,
    name: "water",
  });
  material.userData.surface = "water";
  material.userData.environmentSkipWeather = true;
  const uniforms = {
    uSeaTime: { value: 0 },
    uSwellAmp: { value: hs / 2 },
    uSwellK: { value: 2 * Math.PI / deepWaterWavelengthM(period) },
    // Propagation direction is opposite to the direction the swell comes from. Render (x, z) = (east, -north).
    uSwellDir: { value: new THREE.Vector2(-Math.sin(from), Math.cos(from)) },
    uShallowColour: { value: new THREE.Vector3(...sea.shallowColourLinear) },
    uDeepColour: { value: new THREE.Vector3(...sea.deepColourLinear) },
    uShallowM: { value: sea.shallowFullDepthM },
    uDeepM: { value: sea.deepFullDepthM },
    uF0: { value: sea.specularF0 },
    // Sun direction (render axes, toward the sun) and sun radiance estimate for the glitter lobe.
    uSeaSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSeaSunRadiance: { value: new THREE.Vector3(0, 0, 0) },
    uSeaGlitter: { value: 1 },
    // 0 = fallback look (no sky reflection, before the PMREM is ready), 1 = full sky reflection.
    uSeaEnvMix: { value: 0 },
    // Previous sky capture and its weight during a time-of-day recapture cross-fade (0 = none).
    uSeaEnvPrev: { value: null as THREE.Texture | null },
    uSeaEnvPrevMix: { value: 0 },
    // Sky-diffuse scale from the sky PMREM once scene environment lighting replaces the hemisphere
    // sky fill (0 = old look: the PMREM is reflection only). See skyEnvLighting.ts.
    uSeaSkyDiffuse: { value: 0 },
    uSeaIsWater: { value: isWater ? 1 : 0 },
  };
  material.userData.calmSeaUniforms = uniforms;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${SEA_PARS}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vWaterDepthM = waterDepthM;
        vec4 seaWorld = modelMatrix * vec4(transformed, 1.0);
        float phase = uSwellK * dot(seaWorld.xz, uSwellDir) - uSeaTime * 6.2831853 / ${period.toFixed(3)};
        // Shoaling: amplitude grows as depth falls, capped.
        float shoal = clamp(pow(max(vWaterDepthM, 0.3) / 10.0, -0.25), 1.0, 2.0);
        transformed.y += uSwellAmp * shoal * sin(phase);
        vSeaWorld = seaWorld.xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
        varying float vWaterDepthM;
        varying vec3 vSeaWorld;
        uniform vec3 uShallowColour;
        uniform vec3 uDeepColour;
        uniform float uShallowM;
        uniform float uDeepM;
        uniform float uF0;
        uniform float uSeaTime;
        uniform float uSeaIsWater;
        vec3 seaWaterBody;
        uniform vec3 uSeaSunDir;
        uniform vec3 uSeaSunRadiance;
        uniform float uSeaGlitter;
        uniform float uSeaEnvMix;
        uniform samplerCube uSeaEnvPrev;
        uniform float uSeaEnvPrevMix;
        uniform float uSeaSkyDiffuse;`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec3 diffuse = diffuseColor.rgb;
        float shallowW = 1.0 - smoothstep(uShallowM, uDeepM, vWaterDepthM);
        diffuseColor.rgb = mix(uDeepColour, uShallowColour, shallowW);
        // Shore break foam where the swell height exceeds ~0.78 of depth.
        float brk = smoothstep(0.55, 0.78, ${(hs).toFixed(3)} / max(vWaterDepthM, 0.05));
        float foamNoise = 0.5 + 0.5 * sin(vSeaWorld.x * 1.7 + vSeaWorld.z * 1.3 + uSeaTime * 0.8);
        float foam = brk * (0.65 + 0.35 * foamNoise);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.87, 0.86), foam);
        // Depth-based effects belong to the water surface only. A mesh that is not water (for
        // example the seawall, surface "landmark") keeps its own colour even if it carries depth.
        if (uSeaIsWater < 0.5) diffuseColor.rgb = diffuse;
        seaWaterBody = diffuseColor.rgb;`)
      .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
        material.specularColor = vec3(uF0);
        material.specularF90 = 1.0;`)
      .replace("#include <lights_fragment_maps>", `#include <lights_fragment_maps>
        #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM ) && defined( RE_IndirectDiffuse )
          // The PMREM is only a reflection source here. Its diffuse irradiance would add the sky
          // a second time on top of the hemisphere light, so remove it and keep the specular.
          // uSeaSkyDiffuse 0: remove it all (hemisphere supplies the sky fill).
          // Above 0: keep uSeaSkyDiffuse x the PMREM diffuse, scaled so it replaces the faded
          // hemisphere sky fill (environment lighting on).
          irradiance -= ( 1.0 - uSeaSkyDiffuse / max( envMapIntensity, 1e-4 ) ) * getIBLIrradiance( geometryNormal );
        #endif
        #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM ) && defined( RE_IndirectSpecular )
          // Cross-fade the environment specular in with the reflection (uSeaEnvMix 0 = fallback look).
          radiance -= ( 1.0 - uSeaEnvMix ) * iblRadiance;
        #endif`)
      .replace("#include <opaque_fragment>", `
        // Before opaque_fragment writes outgoingLight, and before the aerial-perspective haze
        // that is appended after opaque_fragment, so distant sea still fades into the sky.
        {
          // Schlick Fresnel, F0 = 0.02: about 2 % looking straight down, rising to 1 at grazing.
          vec3 seaN = inverseTransformDirection(normal, viewMatrix);
          vec3 seaV = normalize(cameraPosition - vSeaWorld);
          float cosT = clamp(dot(seaN, seaV), 0.0, 1.0);
          float fres = uF0 + (1.0 - uF0) * pow(1.0 - cosT, 5.0);
          // Below the surface the reflection is replaced by the body colour.
          if (!gl_FrontFacing || uSeaIsWater < 0.5) fres = 0.0;
          vec3 body = outgoingLight;
          #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
            vec3 refl = reflect(-seaV, seaN);
            refl.y = abs(refl.y);
            vec3 skyRefl = textureLod(envMap, envMapRotation * refl, roughnessToMip(material.roughness)).rgb;
            if (uSeaEnvPrevMix > 0.0) {
              vec3 prevRefl = textureLod(uSeaEnvPrev, envMapRotation * refl, roughnessToMip(material.roughness)).rgb;
              skyRefl = mix(skyRefl, prevRefl, uSeaEnvPrevMix);
            }
            // Reflected sky plus the water body seen through the surface (refracted, attenuated).
            body = mix(outgoingLight, skyRefl, fres * uSeaEnvMix);
          #endif
          // Cox-Munk sun glitter. Clean-sea slope variances at wind speed U (m/s):
          //   up/down-wind 0.00316 U, cross-wind 0.003 + 0.00192 U. Near calm the residual
          //   slope variance is about 0.003, so the lobe stays narrow and bright.
          float mss = max(0.003, 0.003 + 0.00512 * ${PUERTO_PLATA_CALM_SUNNY.wind.speed10Mps.toFixed(2)});
          vec3 H = normalize(seaV + uSeaSunDir);
          float hn = max(dot(seaN, H), 1e-3);
          float slope2 = (1.0 - hn * hn) / (hn * hn);
          float pdf = exp(-slope2 / mss) / (3.14159265 * mss);
          float cosI = max(dot(seaN, uSeaSunDir), 0.0);
          float vh = max(dot(seaV, H), 1e-3);
          float fresH = uF0 + (1.0 - uF0) * pow(1.0 - vh, 5.0);
          // Radiance = sun irradiance × Fresnel × pdf / (4 cosθv cos⁴θn).
          float glitter = fresH * pdf / max(4.0 * cosT * hn * hn * hn * hn, 1e-4) * cosI;
          vec3 sunGlint = clamp(uSeaSunRadiance * glitter * uSeaGlitter, vec3(0.0), vec3(60000.0));
          if (!gl_FrontFacing || uSeaIsWater < 0.5) sunGlint = vec3(0.0);
          if (uSeaIsWater < 0.5) body = outgoingLight;
          outgoingLight = body + sunGlint;
        }
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => "calm-sea-pp-v5-skydiffuse";
  return material;
}

/** Advance the swell phase from simulation time, so pause freezes the sea. */
export function setCalmSeaTime(material: THREE.Material, simTimeS: number): void {
  const u = material.userData.calmSeaUniforms as { uSeaTime: { value: number } } | undefined;
  if (u) u.uSeaTime.value = simTimeS;
}

export type WaterDepthSampler = (north: number, east: number) => number | null;

/** Deep-water fallback when Maps has not supplied a depth, metres. */
export const DEEP_WATER_FALLBACK_M = 20;

/**
 * Fill `waterDepthM` from the world sampler when it exists.
 * Vertex positions are render axes (east, up, −north). Missing samples stay deep.
 */
export function writeWaterDepthAttribute(mesh: THREE.Mesh, sample?: WaterDepthSampler | null): void {
  const position = mesh.geometry.getAttribute("position");
  const count = position.count;
  const depth = new Float32Array(count);
  mesh.updateWorldMatrix(true, false);
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    let d = DEEP_WATER_FALLBACK_M;
    if (sample) {
      v.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      const north = -v.z;
      const east = v.x;
      const got = sample(north, east);
      if (got !== null && Number.isFinite(got)) d = Math.max(0, got);
    }
    depth[i] = d;
  }
  mesh.geometry.setAttribute("waterDepthM", new THREE.BufferAttribute(depth, 1));
}

/**
 * True only for water surfaces. Meshes whose name merely contains "sea" (art-seawall,
 * malecon-seawall, surface "landmark") are not water, even if an earlier pass tagged their
 * material. Collision proxies are never drawn, so they are skipped.
 */
export function isWaterSurfaceMesh(mesh: THREE.Mesh): boolean {
  const surface = mesh.userData.surface;
  if (typeof surface === "string" && surface !== "water") return false;
  if (/^collision-/.test(mesh.name)) return false;
  for (let p: THREE.Object3D | null = mesh.parent; p; p = p.parent) {
    if (/collision/.test(p.name)) return false;
  }
  if (surface === "water") return true;
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return mats.some((m) => m && (m.userData.surface === "water" || m.name === "water"));
}

function isCalmSeaMaterial(material: THREE.Material): boolean {
  return material.userData.calmSeaUniforms !== undefined;
}

/**
 * Replace the material of every water mesh under root that does not have the calm-sea material
 * yet, including water chunks that streamed in after the release look was attached.
 * Returns the materials created by this call.
 */
export function applyCalmSea(
  root: THREE.Object3D,
  options: CalmSeaOptions = {},
  sampleDepth?: WaterDepthSampler | null,
): THREE.MeshStandardMaterial[] {
  const created: THREE.MeshStandardMaterial[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const current = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    if (current && isCalmSeaMaterial(current)) return;
    if (!isWaterSurfaceMesh(mesh)) return;
    if (sampleDepth || !mesh.geometry.getAttribute("waterDepthM")) writeWaterDepthAttribute(mesh, sampleDepth);
    const material = createCalmSeaMaterial(options, true);
    mesh.material = material;
    created.push(material);
  });
  return created;
}

/** Sun direction (render axes, toward the sun) and direct sun irradiance for the glitter lobe. */
export function setCalmSeaSun(
  material: THREE.Material,
  sunDir: THREE.Vector3,
  sunIrradiance: THREE.Vector3,
): void {
  const u = material.userData.calmSeaUniforms as
    | { uSeaSunDir: { value: THREE.Vector3 }; uSeaSunRadiance: { value: THREE.Vector3 } }
    | undefined;
  if (!u) return;
  u.uSeaSunDir.value.copy(sunDir);
  u.uSeaSunRadiance.value.copy(sunIrradiance);
}

/** Assign the PMREM of the release sky as the reflection source of a calm-sea material. */
export function setCalmSeaEnvironment(material: THREE.MeshStandardMaterial, envMap: THREE.Texture | null): void {
  if (material.envMap === envMap) return;
  material.envMap = envMap;
  material.needsUpdate = true;
}

/** Previous sky capture shown during a recapture cross-fade; weight 0 disables it. */
export function setCalmSeaPreviousEnvironment(material: THREE.Material, prev: THREE.Texture | null, weight: number): void {
  const u = material.userData.calmSeaUniforms as
    | { uSeaEnvPrev?: { value: THREE.Texture | null }; uSeaEnvPrevMix?: { value: number } }
    | undefined;
  if (!u?.uSeaEnvPrev || !u.uSeaEnvPrevMix) return;
  u.uSeaEnvPrev.value = prev;
  u.uSeaEnvPrevMix.value = prev ? weight : 0;
}

/** Cross-fade weight of the sky reflection, 0 = fallback look, 1 = full reflection. */
export function setCalmSeaEnvironmentMix(material: THREE.Material, mix: number): void {
  const u = material.userData.calmSeaUniforms as { uSeaEnvMix?: { value: number } } | undefined;
  if (u?.uSeaEnvMix) u.uSeaEnvMix.value = mix;
}

/** Render-space Y of the horizon skirt: 0.25 m below sea level for this origin. */
export function seaHorizonSkirtY(originElevM: number): number {
  // NED down maps to render −Y, so sea level is Y = −originElev.
  return -originElevM - 0.25;
}

/**
 * Sea skirt beyond the terrain tile, so the horizon is water rather than the dark
 * downward sky seen past the map edge. Sits 0.25 m below sea level to avoid z-fighting.
 */
export function createSeaHorizonSkirt(radiusM = 40000, originElevM = 0): THREE.Mesh {
  // A disc under the whole map. Land and the mapped sea sit above it, so only the
  // area past the terrain edge is visible.
  const geo = new THREE.CircleGeometry(radiusM, 96);
  geo.rotateX(-Math.PI / 2);
  const depth = new Float32Array(geo.getAttribute("position").count).fill(DEEP_WATER_FALLBACK_M);
  geo.setAttribute("waterDepthM", new THREE.BufferAttribute(depth, 1));
  const mesh = new THREE.Mesh(geo, createCalmSeaMaterial());
  mesh.userData.surface = "water";
  mesh.name = "release-sea-horizon";
  mesh.position.y = seaHorizonSkirtY(originElevM);
  mesh.frustumCulled = false;
  mesh.receiveShadow = false;
  return mesh;
}

/**
 * Scale of the sky PMREM diffuse irradiance kept on a calm-sea material, in scene-environment
 * intensity units (0 = reflection only, the look before environment lighting).
 */
export function setCalmSeaSkyDiffuse(material: THREE.Material, scale: number): void {
  const u = material.userData.calmSeaUniforms as { uSeaSkyDiffuse?: { value: number } } | undefined;
  if (!u?.uSeaSkyDiffuse) return;
  u.uSeaSkyDiffuse.value = scale;
}
