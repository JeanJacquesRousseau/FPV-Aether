/**
 * Physics environment contract (v1.2). Physics calls sample(t, posNed) once at
 * the start of each step and copies the returned factors immediately.
 */
export type {
  BatteryFactors,
  Environment,
  EnvironmentSample,
  PrecipitationFactors,
} from "../physics/ref/environment";

export type WeatherPresetId = "calm" | "windy" | "cloudy" | "sunny" | "rain" | "snow";
