import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.qa.test.ts"],
    setupFiles: ["tests/setup/resetInputState.ts"],
    // Map loads and chunk builds sit near Vitest's 5 s default on a busy runner.
    testTimeout: 20_000,
  },
});
