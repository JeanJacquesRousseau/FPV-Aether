import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { hasGoogleMapsKey, readEnvMapKeys, resolveMapKeys } from "../../src/world/mapKeys";

const mapKeysSource = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../../src/world/mapKeys.ts"),
  "utf8",
);

describe("map keys", () => {
  it("reads a Google Maps key from Settings and ignores empty env keys", () => {
    const stored = { googleMapsApiKey: "  settings-key  ", cesiumIonToken: "" };
    const resolved = resolveMapKeys(stored);
    expect(resolved.googleMapsApiKey).toBe("settings-key");
    expect(hasGoogleMapsKey(resolved)).toBe(true);
    expect(readEnvMapKeys()).toEqual({ googleMapsApiKey: "", cesiumIonToken: "" });
  });

  it("does not read Vite env keys that would be inlined into the bundle", () => {
    expect(mapKeysSource).not.toMatch(/import\.meta\.env/);
    expect(mapKeysSource).not.toMatch(/VITE_GOOGLE_MAPS_API_KEY/);
    expect(mapKeysSource).not.toMatch(/VITE_CESIUM_ION_TOKEN/);
  });
});
