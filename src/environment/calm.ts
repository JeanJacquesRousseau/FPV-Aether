import { createEnvironmentSample, type Environment, type EnvironmentSample, type Vec3 } from "./types";

const CALM_SAMPLE: EnvironmentSample = createEnvironmentSample();

/**
 * Stateless calm ISA default. Safe to reuse across independent physics runs
 * because it does not advance an internal clock.
 */
export const CALM_AIR_DENSITY = 1.225;

export const CALM_ENVIRONMENT: Environment = {
  sample(_t: number, _posNed: Vec3): EnvironmentSample {
    return CALM_SAMPLE;
  },
  reset(): void {},
  airDensity(): number {
    return 1.225;
  },
};
