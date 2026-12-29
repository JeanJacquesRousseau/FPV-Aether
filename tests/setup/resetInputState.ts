import { beforeEach } from "vitest";
import { clearFingerprintedProfiles } from "../../src/input/bindings";

/** Local stand-in until feat/scaffold-pr lands resetInputState(). */
export function resetInputState(): void {
  clearFingerprintedProfiles();
  try {
    globalThis.localStorage?.clear();
  } catch {
    // Node tests may not provide localStorage.
  }
}

beforeEach(() => {
  resetInputState();
});
