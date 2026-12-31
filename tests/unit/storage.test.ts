import { beforeEach, describe, expect, it } from "vitest";
import { resetInputState } from "../../src/input/bindings";
import { createSettingsStore } from "../../src/input/storage";
import { loadSettings, saveSettings } from "../../src/input/settings";

beforeEach(() => resetInputState());

describe("settings storage", () => {
  it("F9: falls back to memory when localStorage throws SecurityError", () => {
    const throwing = {
      getItem() {
        throw new DOMException("blocked", "SecurityError");
      },
      setItem() {
        throw new DOMException("blocked", "SecurityError");
      },
      removeItem() {
        throw new DOMException("blocked", "SecurityError");
      },
    } as unknown as Storage;
    const result = createSettingsStore(throwing);
    expect(result.persistent).toBe(false);
    const settings = loadSettings(result.store);
    settings.selectedAircraftId = "dji-mini-3";
    saveSettings(result.store, settings);
    expect(loadSettings(result.store).selectedAircraftId).toBe("dji-mini-3");
  });
});
