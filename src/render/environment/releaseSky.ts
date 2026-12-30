import * as THREE from "three";
import { PUERTO_PLATA_CALM_SUNNY } from "../../environment/releasePreset";

/**
 * Physically based clear sky and aerial perspective for the Puerto Plata calm-and-sunny release.
 * Single scattering of Rayleigh and maritime aerosol (Henyey-Greenstein g = 0.76) integrated along
 * the view ray through a spherical atmosphere, plus an isotropic multiple-scattering term fitted to
 * the Hillaire 2020 sky-view behaviour, ozone absorption, and a sun disc with limb darkening.
 * Output is linear radiance in cd/m², tone mapped by the renderer's AgX pass.
 * The same functions give aerial perspective for scene geometry (fog), so haze and sky agree.
 */

const ATMO_GLSL = /* glsl */ `
const float RE = 6360000.0;
const float RA = 6460000.0;
const vec3 BETA_R = vec3(5.802e-6, 13.558e-6, 33.1e-6);
const vec3 BETA_M_S = vec3(3.996e-6, 3.996e-6, 3.996e-6);
const vec3 BETA_M_E = BETA_M_S / 0.97;
const vec3 BETA_O = vec3(0.650e-6, 1.881e-6, 0.085e-6);
uniform float uAerosolScale; // AOD550 / 0.08
uniform vec3 uSunDir;
uniform vec3 uSunIlluminance; // direct normal illuminance, linear RGB lux, top of atmosphere
uniform float uMsTwilight; // 1 in daylight; fades the isotropic multiple-scattering floor after sunset
uniform float uSkyRadianceScale; // 1 in daylight; F28-1 low-sun scale so the opened exposure does not clip the sky
uniform float uSunDiscVisibility; // 1 while the sun's upper limb is above the horizon; 0 once it has set

vec2 raySphere(vec3 o, vec3 d, float r) {
  float b = dot(o, d);
  float c = dot(o, o) - r * r;
  float disc = b * b - c;
  if (disc < 0.0) return vec2(1.0, -1.0);
  float s = sqrt(disc);
  return vec2(-b - s, -b + s);
}

vec3 transmittanceToSun(vec3 p, vec3 s) {
  vec2 a = raySphere(p, s, RA);
  vec2 g = raySphere(p, s, RE);
  // A miss returns (1, -1). g.y >= g.x means the ray really meets the sphere.
  if (g.y >= g.x && g.x > 0.0 && dot(p, s) < 0.0) return vec3(0.0);
  float L = a.y;
  float odR = 0.0, odM = 0.0, odO = 0.0;
  const int N = 8;
  float dl = L / float(N);
  for (int i = 0; i < N; i++) {
    vec3 q = p + s * (float(i) + 0.5) * dl;
    float h = length(q) - RE;
    odR += exp(-h / 8000.0);
    odM += exp(-h / 1200.0);
    odO += max(0.0, 1.0 - abs(h - 25000.0) / 15000.0);
  }
  vec3 tau = BETA_R * odR * dl + BETA_M_E * uAerosolScale * odM * dl + BETA_O * odO * dl;
  return exp(-tau);
}

// Radiance scattered toward the viewer along a ray from origin o (planet-centred) in direction d,
// up to maxDist. Returns inscattered radiance and writes the view transmittance.
vec3 scatter(vec3 o, vec3 d, float maxDist, out vec3 viewT) {
  vec2 a = raySphere(o, d, RA);
  float L = a.y;
  vec2 g = raySphere(o, d, RE);
  // Rays between the horizontal and the horizon dip miss the ground. raySphere reports a miss as
  // (1, -1); treating g.x > 0 as a hit shortened those paths to 1 m and drew a black horizon band.
  if (g.y >= g.x && g.x > 0.0) L = min(L, g.x);
  L = min(L, maxDist);
  const int N = 12;
  float dl = L / float(N);
  float cosT = dot(d, uSunDir);
  float pr = 3.0 / (16.0 * 3.14159265) * (1.0 + cosT * cosT);
  float gg = 0.76;
  float pm = (1.0 - gg * gg) / (4.0 * 3.14159265 * pow(1.0 + gg * gg - 2.0 * gg * cosT, 1.5));
  vec3 sumR = vec3(0.0), sumM = vec3(0.0), ms = vec3(0.0);
  vec3 T = vec3(1.0);
  float isoSum = 0.0;
  for (int i = 0; i < N; i++) {
    vec3 p = o + d * (float(i) + 0.5) * dl;
    float h = max(0.0, length(p) - RE);
    float dR = exp(-h / 8000.0);
    float dM = exp(-h / 1200.0);
    float dO = max(0.0, 1.0 - abs(h - 25000.0) / 15000.0);
    vec3 ext = BETA_R * dR + BETA_M_E * uAerosolScale * dM + BETA_O * dO;
    vec3 stepT = exp(-ext * dl);
    vec3 Ts = transmittanceToSun(p, uSunDir);
    // Analytic integral of T * step over the segment.
    vec3 integ = T * (1.0 - stepT) / max(ext, vec3(1e-12));
    sumR += integ * Ts * BETA_R * dR;
    sumM += integ * Ts * BETA_M_S * uAerosolScale * dM;
    float sunUp = max(0.0, dot(normalize(p), uSunDir));
    ms += integ * (BETA_R * dR + BETA_M_S * uAerosolScale * dM) * (0.08 * uMsTwilight + 0.25 * sunUp);
    T *= stepT;
  }
  viewT = T;
  vec3 raw = uSunIlluminance * (sumR * pr + sumM * pm + ms / (4.0 * 3.14159265)) * uSkyRadianceScale;
  if (uSkyRadianceScale < 1.0) {
    // Low sun: keep the upper sky blue and the horizon warm, with less pale haze between them.
    float low = 1.0 - smoothstep(0.25, 1.0, uSkyRadianceScale);
    float upper = smoothstep(0.02, 0.32, d.y);
    float lum = dot(raw, vec3(0.2126, 0.7152, 0.0722));
    vec3 blue = lum * vec3(0.45, 0.96, 2.02);
    raw = mix(raw, blue, 0.72 * low * upper);
    float toward = max(0.0, dot(normalize(vec2(d.x, d.z) + vec2(1e-6)), normalize(vec2(uSunDir.x, uSunDir.z) + vec2(1e-6))));
    raw *= 1.0 - low * (0.42 - 0.17 * toward * toward);
    float l2 = dot(raw, vec3(0.2126, 0.7152, 0.0722));
    raw = max(vec3(0.0), mix(vec3(l2), raw, 1.0 + 0.35 * low));
  }
  return raw;
}
`;

export interface ReleaseSky {
  readonly material: THREE.ShaderMaterial;
  setSun(directionRender: THREE.Vector3, directNormalLinear: readonly [number, number, number], directNormalLux: number): void;
}

export function createReleaseSkyMaterial(): THREE.ShaderMaterial {
  const sky = PUERTO_PLATA_CALM_SUNNY.sky;
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uAerosolScale: { value: sky.aod550 / 0.08 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunIlluminance: { value: new THREE.Vector3(128000, 128000, 128000) },
      uCameraAltM: { value: 12 },
      uMsTwilight: { value: 1 },
      uSkyRadianceScale: { value: 1 },
      uSunDiscVisibility: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vDir;
      uniform float uCameraAltM;
      ${ATMO_GLSL}
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        // Render y is up.
        vec3 d = normalize(vec3(vDir.x, max(vDir.y, -0.02), vDir.z));
        vec3 o = vec3(0.0, RE + uCameraAltM, 0.0);
        vec3 viewT;
        vec3 L = scatter(o, d, 1e12, viewT);
        // Sun disc: filled, angular radius 0.2666 deg, limb darkening I(mu)/I(1) = 1 - u (1 - mu), u = 0.6.
        // Compare cosines so the test keeps precision near the sun; edge antialiased over ~1e-5 in cosine.
        float cosR = cos(0.00465259);
        float cosA = dot(normalize(vDir), normalize(uSunDir));
        float disc = smoothstep(cosR - 1.0e-5, cosR + 1.0e-5, cosA);
        if (disc > 0.0 && vDir.y > -0.02) {
          float sinR2 = 1.0 - cosR * cosR;
          float mu = sqrt(clamp((cosA * cosA - cosR * cosR) / sinR2, 0.0, 1.0));
          float limb = 1.0 - 0.6 * (1.0 - mu);
          // Disc radiance so the integrated disc equals the direct normal illuminance.
          float omega = 2.0 * 3.14159265 * (1.0 - cosR);
          L += uSunIlluminance * viewT * limb / (omega * 0.7) * disc * uSunDiscVisibility;
        }
        // Guard the tone mapper: a non-finite or negative scattering result becomes a white or black speck.
        L = vec3(
          (isnan(L.r) || isinf(L.r)) ? 0.0 : L.r,
          (isnan(L.g) || isinf(L.g)) ? 0.0 : L.g,
          (isnan(L.b) || isinf(L.b)) ? 0.0 : L.b);
        L = clamp(L, vec3(0.0), vec3(1.0e6));
        gl_FragColor = vec4(L, 1.0);
        #include <logdepthbuf_fragment>
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/**
 * Aerial perspective for lit scene materials: replaces the built-in fog with the same scattering
 * model, so distant terrain such as Pico Isabel de Torres fades toward the sky behind it.
 */
export function applyAerialPerspective(material: THREE.Material, shared: Record<string, THREE.IUniform>): void {
  if (material.userData.releaseAerial === true) return;
  if (!(material instanceof THREE.MeshStandardMaterial) && !(material instanceof THREE.MeshPhysicalMaterial) && !(material instanceof THREE.MeshLambertMaterial)) return;
  material.userData.releaseAerial = true;
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    Object.assign(shader.uniforms, shared);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform float uCameraAltM;\n${ATMO_GLSL}`)
      .replace("#include <opaque_fragment>", `#include <opaque_fragment>
        #ifdef USE_FOG
          // View ray in world space; render axes (east, up, -north).
          vec3 apWorld = (inverse(viewMatrix) * vec4(-vViewPosition, 1.0)).xyz;
          vec3 apDir = normalize(apWorld - cameraPosition);
          vec3 apO = vec3(0.0, RE + uCameraAltM, 0.0);
          vec3 apT;
          vec3 apL = scatter(apO, apDir, length(apWorld - cameraPosition), apT);
          apL = vec3(
            (isnan(apL.r) || isinf(apL.r)) ? 0.0 : apL.r,
            (isnan(apL.g) || isinf(apL.g)) ? 0.0 : apL.g,
            (isnan(apL.b) || isinf(apL.b)) ? 0.0 : apL.b);
          apT = vec3(
            (isnan(apT.r) || isinf(apT.r)) ? 1.0 : apT.r,
            (isnan(apT.g) || isinf(apT.g)) ? 1.0 : apT.g,
            (isnan(apT.b) || isinf(apT.b)) ? 1.0 : apT.b);
          gl_FragColor.rgb = clamp(gl_FragColor.rgb * apT + apL, vec3(0.0), vec3(1.0e6));
        #endif`);
    shader.vertexShader = shader.vertexShader
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|release-aerial-v2`;
  material.needsUpdate = true;
}
