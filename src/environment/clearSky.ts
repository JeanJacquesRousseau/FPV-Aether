/**
 * Clear-sky radiometry for the Puerto Plata calm-and-sunny release.
 * Spectral 380..780 nm at 5 nm, CIE 1931 2° observer (Wyman, Sloan and Shirley 2013 fit).
 * Vertical optical depths: Rayleigh 0.00864 λ^-3.916 scaled by pressure, aerosol AOD550 (λ/0.55)^-α,
 * ozone Chappuis band. Relative air mass after Kasten and Young (1989).
 * Rendering only: nothing here is read by physics sampling, so determinism is unaffected.
 */

export interface ClearSkyInputs {
  readonly aod550: number;
  readonly angstromAlpha: number;
  readonly aerosolSingleScatteringAlbedo: number;
  readonly ozoneDobson: number;
  readonly pressureHpa: number;
  readonly groundAlbedo: number;
}

export interface ClearSkyLighting {
  readonly airMass: number;
  /** Direct normal illuminance, lux. */
  readonly directNormalLux: number;
  /** Direct sun on a horizontal surface, lux. */
  readonly directHorizontalLux: number;
  /** Diffuse sky on a horizontal surface, lux. */
  readonly diffuseHorizontalLux: number;
  readonly globalHorizontalLux: number;
  /** Linear-sRGB chromaticity of the direct sun, normalised to unit luminance. */
  readonly sunColourLinear: readonly [number, number, number];
  /** Linear-sRGB chromaticity of the diffuse sky irradiance, unit luminance. */
  readonly skyColourLinear: readonly [number, number, number];
  /** Reflected-light EV100 for an 18 % grey horizontal surface under the global illuminance. */
  readonly ev100: number;
  /** Broadband 380–780 nm irradiances, W/m², for comparison with clear-sky models. */
  readonly directNormalWm2: number;
  readonly diffuseHorizontalWm2: number;
}

const N = 81;
const WL = new Float64Array(N);
for (let i = 0; i < N; i++) WL[i] = 380 + 5 * i;

function gauss(x: number, mu: number, s1: number, s2: number): number {
  const s = x < mu ? s1 : s2;
  const t = (x - mu) / s;
  return Math.exp(-0.5 * t * t);
}

const XBAR = new Float64Array(N);
const YBAR = new Float64Array(N);
const ZBAR = new Float64Array(N);
// Extraterrestrial solar spectral irradiance, W m^-2 nm^-1, coarse table.
const E0_WL = [380, 400, 420, 440, 460, 480, 500, 520, 540, 560, 580, 600, 620, 640, 660, 680, 700, 720, 740, 760, 780];
const E0_TAB = [1.12, 1.70, 1.75, 1.87, 2.05, 2.07, 1.94, 1.87, 1.88, 1.84, 1.82, 1.75, 1.70, 1.63, 1.55, 1.49, 1.42, 1.36, 1.29, 1.24, 1.19];
const E0 = new Float64Array(N);
for (let i = 0; i < N; i++) {
  const w = WL[i]!;
  XBAR[i] = 1.056 * gauss(w, 599.8, 37.9, 31.0) + 0.362 * gauss(w, 442.0, 16.0, 26.7) - 0.065 * gauss(w, 501.1, 20.4, 26.2);
  YBAR[i] = 0.821 * gauss(w, 568.8, 46.9, 40.5) + 0.286 * gauss(w, 530.9, 16.3, 31.1);
  ZBAR[i] = 1.217 * gauss(w, 437.0, 11.8, 36.0) + 0.681 * gauss(w, 459.0, 26.0, 13.8);
  let j = 0;
  while (j < E0_WL.length - 2 && E0_WL[j + 1]! < w) j++;
  const t = (w - E0_WL[j]!) / (E0_WL[j + 1]! - E0_WL[j]!);
  E0[i] = E0_TAB[j]! + t * (E0_TAB[j + 1]! - E0_TAB[j]!);
}

const KM = 683.002;

/** Broadband irradiance, W/m², of a spectrum stored in W m⁻² nm⁻¹. */
function irradianceWm2(spectrum: Float64Array): number {
  let sum = 0;
  for (let i = 0; i < N; i++) sum += spectrum[i]! * ((i === 0 || i === N - 1) ? 2.5 : 5);
  return sum;
}

/** Relative optical air mass, Kasten and Young 1989. Apparent elevation in degrees. */
export function relativeAirMass(elevationDeg: number): number {
  const z = 90 - elevationDeg;
  return 1 / (Math.cos(z * Math.PI / 180) + 0.50572 * Math.pow(96.07995 - z, -1.6364));
}

function xyz(spectrum: Float64Array): [number, number, number] {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < N; i++) {
    // Trapezoid weights: interior 5 nm, ends 2.5 nm.
    const w = (i === 0 || i === N - 1) ? 2.5 : 5;
    x += spectrum[i]! * XBAR[i]! * w;
    y += spectrum[i]! * YBAR[i]! * w;
    z += spectrum[i]! * ZBAR[i]! * w;
  }
  return [x * KM, y * KM, z * KM];
}

function unitLuminanceLinear(spectrum: Float64Array): [number, number, number] {
  const [x, y, z] = xyz(spectrum);
  let r = (3.2406 * x - 1.5372 * y - 0.4986 * z) / y;
  let g = (-0.9689 * x + 1.8758 * y + 0.0415 * z) / y;
  let b = (0.0557 * x - 0.2040 * y + 1.0570 * z) / y;
  // No light (sun well below the horizon): the chromaticity is undefined (0/0). Return a finite
  // neutral value instead of NaN, which would poison the hemisphere light colour.
  if (!(y > 0)) return [1, 1, 1];
  r = Math.max(0, r); g = Math.max(0, g); b = Math.max(0, b);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [r / lum, g / lum, b / lum];
}

const direct = new Float64Array(N);
const diffuse = new Float64Array(N);

/**
 * Sun and sky illuminance and colour for a clear sky at the given apparent sun elevation.
 * Diffuse sky uses a single-scattering estimate (half of Rayleigh-scattered light and 90 % of
 * aerosol-scattered light reach the ground) closed by a 1.25 multiple-scattering factor, then a
 * ground-bounce term albedo × global / (1 − albedo × sky albedo), sky albedo 0.25.
 */
export function clearSkyLighting(apparentElevationDeg: number, p: ClearSkyInputs): ClearSkyLighting {
  const elev = Math.max(apparentElevationDeg, -2);
  const m = relativeAirMass(Math.max(elev, 0));
  const mu = Math.max(0, Math.sin(elev * Math.PI / 180));
  for (let i = 0; i < N; i++) {
    const l = WL[i]! / 1000;
    const w = WL[i]!;
    const tr = 0.00864 * Math.pow(l, -3.916) * (p.pressureHpa / 1013.25);
    const ta = p.aod550 * Math.pow(l / 0.55, -p.angstromAlpha);
    const k = 0.055 * Math.exp(-0.5 * ((w - 600) / 55) ** 2) + 0.02 * Math.exp(-0.5 * ((w - 520) / 40) ** 2);
    const to = k * p.ozoneDobson / 300 * 0.9;
    const Tr = Math.exp(-tr * m), Ta = Math.exp(-ta * m), To = Math.exp(-to * m);
    direct[i] = E0[i]! * Tr * Ta * To;
    const sr = E0[i]! * To * Ta * (1 - Tr) * 0.5;
    const sa = E0[i]! * To * Tr * (1 - Math.exp(-ta * p.aerosolSingleScatteringAlbedo * m)) * 0.9;
    // Horizontal diffuse irradiance: the scattered fraction applies to the beam on a horizontal
    // surface, E0·cos(zenith). Without mu the diffuse was ~1/sin(elevation) too large, 34 klx
    // instead of ~12 klx at the 20° default sun.
    diffuse[i] = (sr + sa) * 1.25 * mu;
  }
  const directNormalLux = xyz(direct)[1];
  const directHorizontalLux = directNormalLux * mu;
  let diffuseHorizontalLux = xyz(diffuse)[1];
  const a = Math.min(0.9, Math.max(0, p.groundAlbedo));
  diffuseHorizontalLux += a * 0.25 * (directHorizontalLux + diffuseHorizontalLux) / (1 - a * 0.25);
  const globalHorizontalLux = directHorizontalLux + diffuseHorizontalLux;
  const grey = 0.18 * globalHorizontalLux / Math.PI;
  return {
    airMass: m,
    directNormalLux,
    directHorizontalLux,
    diffuseHorizontalLux,
    globalHorizontalLux,
    sunColourLinear: unitLuminanceLinear(direct),
    skyColourLinear: unitLuminanceLinear(diffuse),
    ev100: Math.log2(grey * 100 / 12.5),
    directNormalWm2: irradianceWm2(direct),
    diffuseHorizontalWm2: irradianceWm2(diffuse) * (1 + a * 0.25 / (1 - a * 0.25)),
  };
}

/**
 * Three.js DirectionalLight intensity for a direct normal illuminance, in physical units
 * (Three r155+ lights are in lux; the Lambert BRDF divides by π).
 */
export function directionalLightIntensity(directNormalLux: number): number {
  return directNormalLux;
}

/** toneMappingExposure for a scene EV100, matching the Filament/Frostbite convention. */
export function toneMappingExposureForEv100(ev100: number): number {
  return 1 / (1.2 * Math.pow(2, ev100));
}

/**
 * DJI-style auto exposure. Moves toward the metered EV100 with separate time constants,
 * clamped to the preset range. Frame-rate independent; driven by render dt only (visual).
 */
export class AutoExposure {
  ev100: number;
  constructor(
    initialEv100: number,
    private readonly minEv100: number,
    private readonly maxEv100: number,
    private readonly adaptToDarkerS: number,
    private readonly adaptToBrighterS: number,
  ) {
    this.ev100 = initialEv100;
  }

  update(meteredEv100: number, dtS: number): number {
    const target = Math.min(this.maxEv100, Math.max(this.minEv100, meteredEv100));
    // Higher EV means a brighter scene, so the camera darkens (stops down).
    const tau = target > this.ev100 ? this.adaptToBrighterS : this.adaptToDarkerS;
    const k = tau > 0 ? 1 - Math.exp(-Math.max(0, dtS) / tau) : 1;
    this.ev100 += (target - this.ev100) * k;
    return this.ev100;
  }
}

/**
 * Aerial perspective transmittance along a path of lengthM through air at altitudeMslM.
 * Extinction = Rayleigh + aerosol, aerosol scale height 1.2 km, Rayleigh 8 km.
 */
export function aerialTransmittance(lengthM: number, altitudeMslM: number, p: ClearSkyInputs, wavelengthNm = 550): number {
  const l = wavelengthNm / 1000;
  const betaR = 0.00864 * Math.pow(l, -3.916) * (p.pressureHpa / 1013.25) / 8000 * Math.exp(-altitudeMslM / 8000);
  const betaA = p.aod550 * Math.pow(l / 0.55, -p.angstromAlpha) / 1200 * Math.exp(-altitudeMslM / 1200);
  return Math.exp(-(betaR + betaA) * Math.max(0, lengthM));
}

/** Koschmieder visibility (contrast threshold 0.02 with the 3.912 factor) at sea level, metres. */
export function koschmiederVisibilityM(p: ClearSkyInputs): number {
  return 3.912 / -Math.log(aerialTransmittance(1, 0, p));
}

/**
 * Twilight and night skylight on a horizontal surface, lux, as a function of the sun's geometric
 * elevation. Clear-sky reference values (CIE / Rozenberg): sunset ~400 lx is reached at the horizon
 * by the daylight model above; civil twilight (−6°) ~3.4 lx, nautical (−12°) ~0.01 lx, astronomical
 * night (−18°) and below ~0.001 lx (starlight and airglow). Log-linear between the anchors.
 */
export function twilightDiffuseLux(geometricElevationDeg: number): number {
  const anchors: readonly [number, number][] = [[0, 250], [-6, 3.4], [-12, 0.008], [-18, 0.001]];
  const e = geometricElevationDeg;
  if (e >= 0) return anchors[0]![1];
  for (let i = 1; i < anchors.length; i++) {
    const [e0, l0] = anchors[i - 1]!;
    const [e1, l1] = anchors[i]!;
    if (e >= e1) {
      const t = (e - e0) / (e1 - e0);
      return Math.pow(10, Math.log10(l0) + t * (Math.log10(l1) - Math.log10(l0)));
    }
  }
  return anchors[anchors.length - 1]![1];
}

/**
 * Direct-sun visibility across sunset and sunrise: 1 while the sun's centre is at or above the
 * horizon, falling smoothly to exactly 0 when the upper limb sets (geometric −0.833°).
 */
export function directSunBelowHorizonFactor(geometricElevationDeg: number): number {
  const t = Math.min(1, Math.max(0, (geometricElevationDeg + 0.833) / 0.833));
  return t * t * (3 - 2 * t);
}

/**
 * Scale of the sky shader's isotropic multiple-scattering floor (0.08) below the horizon.
 * That floor is a daylight fit and does not depend on the sun, so after sunset the sky stayed at
 * daylight radiance and turned white once exposure opened. Scale it with the twilight skylight,
 * relative to the diffuse skylight at sunset (~250 lx). 1 while the sun is up.
 */
export function twilightSkyScale(geometricElevationDeg: number): number {
  if (geometricElevationDeg >= 0) return 1;
  return Math.min(1, twilightDiffuseLux(geometricElevationDeg) / twilightDiffuseLux(0));
}

/**
 * F28-1: low-sun sky radiance scale.
 * Auto exposure is metered from the horizontal illuminance, which collapses as the sun nears the
 * horizon (cosine and extinction). The sky shader's radiance, lit by the top-of-atmosphere sun,
 * falls much more slowly, so the displayed sky (radiance x exposure) rose until Khronos PBR Neutral
 * clipped it: from about 18:10 to dusk the sky and the sea reflection turned near-white, even while
 * the sun was still up. Scale the sky radiance (and the aerial perspective that shares it) by
 * 2^((EV - EV_REF) * POWER) when the displayed EV100 is below EV_REF, so the sky keeps pace with
 * the exposure. The floor keeps late twilight from going black. Exactly 1 at and above EV_REF,
 * including the 09:00 default (EV 14).
 */
export const LOW_SUN_SKY_EV_REF = 10.9;
export const LOW_SUN_SKY_POWER = 0.8;
export const LOW_SUN_SKY_MIN_SCALE = 0.025;

export function lowSunSkyRadianceScale(ev100: number): number {
  if (!Number.isFinite(ev100) || ev100 >= LOW_SUN_SKY_EV_REF) return 1;
  return Math.max(LOW_SUN_SKY_MIN_SCALE, Math.pow(2, (ev100 - LOW_SUN_SKY_EV_REF) * LOW_SUN_SKY_POWER));
}
