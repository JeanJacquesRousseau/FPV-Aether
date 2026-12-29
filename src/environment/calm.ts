import type { Environment, WindVectorField } from "./types";

const ZERO_WIND: WindVectorField = {
  sample() {
    return { x: 0, y: 0, z: 0 };
  },
};

/** Constant calm default used until a real environment model lands. */
export const CALM_ENVIRONMENT: Environment = {
  weatherPresetId: "calm",
  airDensityKgM3: 1.225,
  wind: ZERO_WIND,
};
