import * as THREE from "three";
import { PUERTO_PLATA_CALM_SUNNY } from "../../environment/releasePreset";
import { deepWaterWavelengthM } from "../../environment/seaLook";

/**
 * Calm tropical sea for the Puerto Plata release. Drop-in replacement for the flat water
 * MeshStandardMaterial: call applyCalmSea(waterMesh) once per water mesh.
 * Needs a depth texture: pass water depth in metres through the attribute `waterDepthM`
 * (FPV Maps). Without it the shader falls back to deep-water colour.
 * Lighting stays with the scene lights; the sun glitter uses the standard specular path with
 * roughness derived from the Cox-Munk slope variance at the preset wind (0 m/s).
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

export function createCalmSeaMaterial(options: CalmSeaOptions = {}): THREE.MeshStandardMaterial {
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
        uniform float uSeaTime;`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float shallowW = 1.0 - smoothstep(uShallowM, uDeepM, vWaterDepthM);
        diffuseColor.rgb = mix(uDeepColour, uShallowColour, shallowW);
        // Shore break foam where the swell height exceeds ~0.78 of depth.
        float brk = smoothstep(0.55, 0.78, ${(hs).toFixed(3)} / max(vWaterDepthM, 0.05));
        float foamNoise = 0.5 + 0.5 * sin(vSeaWorld.x * 1.7 + vSeaWorld.z * 1.3 + uSeaTime * 0.8);
        float foam = brk * (0.65 + 0.35 * foamNoise);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.87, 0.86), foam);`)
      .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
        material.specularColor = vec3(uF0);
        material.specularF90 = 1.0;`);
  };
  material.customProgramCacheKey = () => "calm-sea-pp-v1";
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

/** Replace the material of every water mesh under root. Returns the materials created. */
export function applyCalmSea(
  root: THREE.Object3D,
  options: CalmSeaOptions = {},
  sampleDepth?: WaterDepthSampler | null,
): THREE.MeshStandardMaterial[] {
  const created: THREE.MeshStandardMaterial[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (mesh.userData.surface !== "water" && !mats.some((m) => m.userData.surface === "water")) return;
    if (mats.some((m) => m.userData.calmSeaUniforms)) return;
    if (sampleDepth || !mesh.geometry.getAttribute("waterDepthM")) writeWaterDepthAttribute(mesh, sampleDepth);
    const material = createCalmSeaMaterial(options);
    mesh.material = material;
    created.push(material);
  });
  return created;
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
