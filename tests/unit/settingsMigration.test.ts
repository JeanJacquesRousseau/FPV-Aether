import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { loadSettings, SETTINGS_KEY, SETTINGS_KEY_V1 } from "../../src/input/settings";

beforeEach(() => resetInputState());

function memoryStore(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem(key: string) {
      return data[key] ?? null;
    },
    setItem(key: string, value: string) {
      data[key] = value;
    },
  };
}

describe("F24 settings migration", () => {
  it("reads v1, writes v2, and keeps v1 after a successful migration", () => {
    const store = memoryStore({
      [SETTINGS_KEY_V1]: JSON.stringify({
        throttleMode: "incremental",
        selectedAircraftId: "dji-mini-3",
        googleMapsApiKey: "dummy-key",
        buttons: { arm: 9, reset: 1, camera: 2, debug: 3 },
        axes: {
          roll: { deadzone: 0.06, expo: 0, invert: true },
          pitch: { deadzone: 0.06, expo: 0, invert: true },
          yaw: { deadzone: 0.06, expo: 0, invert: false },
          throttle: { deadzone: 0.06, expo: 0, invert: true },
        },
      }),
    });

    const settings = loadSettings(store);
    expect(settings.throttleMode).toBe("incremental");
    expect(settings.selectedAircraftId).toBe("dji-mini-3");
    expect(settings.googleMapsApiKey).toBe("dummy-key");
    expect(settings.buttons.arm).toBe(9);
    expect(settings.axes.roll.invert).toBe(true);
    expect(settings.axes.pitch.invert).toBe(false);
    expect(settings.incrementalRate).toBe(0.8);
    expect(store.getItem(SETTINGS_KEY)).toContain("dji-mini-3");
    expect(store.getItem(SETTINGS_KEY_V1)).toContain("dji-mini-3");
  });

  it("defaults a fresh profile to remaining flight time and keeps a saved elapsed choice", () => {
    const fresh = loadSettings(memoryStore());
    expect(fresh.osdFlightTime).toBe("remaining");
    const saved = memoryStore({
      [SETTINGS_KEY]: JSON.stringify({ osdFlightTime: "elapsed" }),
    });
    expect(loadSettings(saved).osdFlightTime).toBe("elapsed");
    const missing = memoryStore({
      [SETTINGS_KEY]: JSON.stringify({ osdLook: "dji" }),
    });
    expect(loadSettings(missing).osdFlightTime).toBe("remaining");
  });

  it("keeps v1 when the v2 write fails", () => {
    const data: Record<string, string> = {
      [SETTINGS_KEY_V1]: JSON.stringify({ selectedAircraftId: "dji-mini-3" }),
    };
    const store = {
      getItem(key: string) {
        return data[key] ?? null;
      },
      setItem(key: string, value: string) {
        if (key === SETTINGS_KEY) throw new Error("quota");
        data[key] = value;
      },
    };
    const settings = loadSettings(store);
    expect(settings.selectedAircraftId).toBe("dji-mini-3");
    expect(data[SETTINGS_KEY]).toBeUndefined();
    expect(data[SETTINGS_KEY_V1]).toContain("dji-mini-3");
  });
});
