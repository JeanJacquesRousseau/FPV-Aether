import { createCalmConfig } from "./environment";
import { ENVIRONMENT_LOCATIONS } from "./maps";
import { createPresets, resolvePresetForLocation, type WeatherPreset } from "./presets";
import { PUERTO_PLATA_CALM_SUNNY, releasePresetLocalHour } from "./releasePreset";
import { sliceEnvironmentConfig } from "../release/profile";
import type { EnvironmentConfig, EnvironmentLocation, WeatherPresetId } from "./types";

export const QUICK_PRESET_IDS: WeatherPresetId[] = ["calm", "sunny", "cloudy", "windy", "rain", "snow"];

const PRESETS = createPresets();

export function allPresets(): WeatherPreset[] {
  return PRESETS;
}

export function findPreset(id: string): WeatherPreset {
  if (id === "snow") {
    return PRESETS.find((item) => item.id === "montreal-winter-snow") ?? PRESETS[0]!;
  }
  if (id === "puerto-plata-calm-sunny") {
    return PRESETS.find((item) => item.id === "calm") ?? PRESETS[0]!;
  }
  return PRESETS.find((item) => item.id === id) ?? PRESETS.find((item) => item.id === "calm")!;
}

export function configForPreset(
  presetId: string,
  location: EnvironmentLocation,
  hour?: number,
  timeS = 0,
): EnvironmentConfig {
  if (presetId === "calm") {
    const calm = createCalmConfig();
    return calm;
  }
  if (presetId === "puerto-plata-calm-sunny") {
    return sliceEnvironmentConfig();
  }
  const preset = findPreset(presetId);
  const config = resolvePresetForLocation(preset, location, hour ?? preset.hour, timeS);
  if (presetId === "snow") config.id = "snow";
  return config;
}

export function locationOrTestField(id: string): EnvironmentLocation {
  return ENVIRONMENT_LOCATIONS[id as keyof typeof ENVIRONMENT_LOCATIONS] ?? ENVIRONMENT_LOCATIONS["test-field"];
}

export function presetHour(presetId: string): number {
  if (presetId === PUERTO_PLATA_CALM_SUNNY.id) return releasePresetLocalHour();
  return findPreset(presetId).hour;
}

export function presetDate(presetId: string): string {
  if (presetId === PUERTO_PLATA_CALM_SUNNY.id) return PUERTO_PLATA_CALM_SUNNY.sun.localDate;
  return findPreset(presetId).date;
}
