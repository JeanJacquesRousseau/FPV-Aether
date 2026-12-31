export interface MapKeys {
  googleMapsApiKey: string;
  cesiumIonToken: string;
}

export function readEnvMapKeys(): MapKeys {
  return {
    googleMapsApiKey: (import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? "").trim(),
    cesiumIonToken: (import.meta.env.VITE_CESIUM_ION_TOKEN ?? "").trim(),
  };
}

/** Runtime settings win over Vite env so a published build can take a key without baking it in. */
export function resolveMapKeys(stored: MapKeys, env: MapKeys = readEnvMapKeys()): MapKeys {
  return {
    googleMapsApiKey: stored.googleMapsApiKey.trim() || env.googleMapsApiKey,
    cesiumIonToken: stored.cesiumIonToken.trim() || env.cesiumIonToken,
  };
}

export function hasGoogleMapsKey(keys: MapKeys): boolean {
  return keys.googleMapsApiKey.trim().length > 0;
}

/** Cesium ion is retained only so old settings still parse. The ion route is disabled. */
export function hasMapKey(keys: MapKeys): boolean {
  return hasGoogleMapsKey(keys);
}
