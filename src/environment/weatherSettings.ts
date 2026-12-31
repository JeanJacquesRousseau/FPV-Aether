import { z } from "zod";
import type { KeyValueStore } from "../input/settings";
import type { QualityTier } from "./types";

export const WEATHER_SETTINGS_KEY = "aether-fpv-weather-v1";

const locationWeatherSchema = z.object({
  source: z.enum(["preset", "custom", "live"]),
  presetId: z.string().min(1),
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  localHour: z.number().gte(0).lt(24),
  timeScale: z.union([z.literal(0), z.literal(1), z.literal(60)]),
  seed: z.number().int().gte(0).lte(0xffffffff),
  batteryStart: z.enum(["prewarmed", "coldSoak"]),
});

export const weatherSettingsSchema = z.object({
  version: z.literal(1),
  quality: z.enum(["low", "medium", "high"]),
  adaptiveResolution: z.boolean(),
  lensEffects: z.boolean(),
  byLocation: z.record(z.string(), locationWeatherSchema),
});

export type LocationWeatherSettings = z.infer<typeof locationWeatherSchema>;
export type WeatherSettingsV1 = z.infer<typeof weatherSettingsSchema>;

export function defaultLocationWeather(presetId: string, date: string, hour: number): LocationWeatherSettings {
  return {
    source: "preset",
    presetId,
    localDate: date,
    localHour: hour,
    timeScale: 0,
    seed: 1,
    batteryStart: "prewarmed",
  };
}

export function defaultWeatherSettings(): WeatherSettingsV1 {
  return {
    version: 1,
    quality: "medium",
    adaptiveResolution: true,
    lensEffects: true,
    byLocation: {},
  };
}

export function loadWeatherSettings(store: KeyValueStore | null): WeatherSettingsV1 {
  if (!store) return defaultWeatherSettings();
  try {
    const raw = store.getItem(WEATHER_SETTINGS_KEY);
    if (!raw) return defaultWeatherSettings();
    return weatherSettingsSchema.parse(JSON.parse(raw));
  } catch {
    return defaultWeatherSettings();
  }
}

export function saveWeatherSettings(store: KeyValueStore | null, settings: WeatherSettingsV1): void {
  if (!store) return;
  try {
    store.setItem(WEATHER_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Persistence is optional.
  }
}

export function qualityOrDefault(value: string | undefined): QualityTier {
  return value === "low" || value === "high" || value === "medium" ? value : "medium";
}
