import { beforeEach } from "vitest";
import { resetInputState } from "../../src/input/bindings";

beforeEach(() => {
  resetInputState();
  try {
    globalThis.localStorage?.clear();
  } catch {
    // Node tests may not provide localStorage.
  }
});
