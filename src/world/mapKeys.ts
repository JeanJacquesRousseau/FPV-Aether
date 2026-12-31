export interface MapKeys {
  googleMapsApiKey: string;
  cesiumIonToken: string;
}

const EMPTY_MAP_KEYS: MapKeys = {
  googleMapsApiKey: "",
  cesiumIonToken: "",
};

/**
 * Published and local builds take map keys from Settings only.
 * Vite inlines VITE_ values into the browser bundle, so this module never reads them.
 */
export function readEnvMapKeys(): MapKeys {
  return { ...EMPTY_MAP_KEYS };
}

/** Settings are the only source of a Google Maps key. */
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
