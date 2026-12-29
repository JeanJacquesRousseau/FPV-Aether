import type { Vec3 } from "../physics/math";

export type WeatherPresetId = "calm" | "windy" | "cloudy" | "sunny" | "rain" | "snow";

/** Placeholder wind query. A later owner will replace this with the real field contract. */
export interface WindVectorField {
  sample(position: Vec3, time: number): Vec3;
}

/**
 * Minimal environment snapshot passed into each physics step.
 * This is a stub until the environment owner publishes the full contract.
 */
export interface Environment {
  readonly weatherPresetId: WeatherPresetId;
  readonly airDensityKgM3: number;
  readonly wind: WindVectorField;
}
