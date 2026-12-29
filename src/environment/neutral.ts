import { RHO0, type Environment, type EnvironmentSample } from "../physics/ref/environment";

/**
 * Neutral per-step sample used until the Environment module lands.
 * densityRatio 1, precipitation multipliers 1, wind 0. Sea-level density stays 1.225
 * so a missing densityRatio still yields ρ/ρ0 = 1.
 */
export const NEUTRAL_SAMPLE: EnvironmentSample = {
  windNed: { x: 0, y: 0, z: 0 },
  density: RHO0,
  densityRatio: 1,
  temperatureK: 288.15,
  pressurePa: 101325,
  precipitation: { dragMultiplier: 1, thrustMultiplier: 1 },
};

export const NEUTRAL_ENVIRONMENT: Environment = {
  sample: () => ({
    windNed: { ...NEUTRAL_SAMPLE.windNed },
    density: NEUTRAL_SAMPLE.density,
    densityRatio: NEUTRAL_SAMPLE.densityRatio,
    temperatureK: NEUTRAL_SAMPLE.temperatureK,
    pressurePa: NEUTRAL_SAMPLE.pressurePa,
    precipitation: { dragMultiplier: 1, thrustMultiplier: 1 },
  }),
};

/** Fixture equivalent to the Environment team's createNeutralTestConfig(). */
export function createNeutralTestConfig(): EnvironmentSample {
  return {
    windNed: { x: 0, y: 0, z: 0 },
    density: RHO0,
    densityRatio: 1,
    temperatureK: 288.15,
    pressurePa: 101325,
    precipitation: { dragMultiplier: 1, thrustMultiplier: 1 },
  };
}

export function createNeutralTestEnvironment(): Environment {
  const sample = createNeutralTestConfig();
  return {
    sample: () => ({
      windNed: { ...sample.windNed },
      density: sample.density,
      densityRatio: sample.densityRatio,
      temperatureK: sample.temperatureK,
      pressurePa: sample.pressurePa,
      precipitation: sample.precipitation
        ? { ...sample.precipitation }
        : { dragMultiplier: 1, thrustMultiplier: 1 },
    }),
  };
}
