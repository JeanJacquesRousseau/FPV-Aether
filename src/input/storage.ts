import type { KeyValueStore } from "./settings";

export interface SettingsStoreResult {
  store: KeyValueStore;
  persistent: boolean;
}

export function createMemoryStore(initial: Record<string, string> = {}): KeyValueStore {
  const data = { ...initial };
  return {
    getItem(key: string) {
      return data[key] ?? null;
    },
    setItem(key: string, value: string) {
      data[key] = value;
    },
  };
}

/** Use localStorage when it works; otherwise keep settings in memory. */
export function createSettingsStore(candidate?: Storage | null): SettingsStoreResult {
  try {
    const storage = candidate ?? (typeof localStorage === "undefined" ? null : localStorage);
    if (!storage) return { store: createMemoryStore(), persistent: false };
    const probe = "__aether_fpv_store_probe__";
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return { store: storage, persistent: true };
  } catch {
    return { store: createMemoryStore(), persistent: false };
  }
}
