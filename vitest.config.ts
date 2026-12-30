import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@dji-fpv-builder": fileURLToPath(new URL("./models/dji-fpv/buildDjiFpv.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.qa.test.ts"],
    setupFiles: ["tests/setup/resetInputState.ts"],
    // Map loads and chunk builds sit near Vitest's 5 s default on a busy runner.
    testTimeout: 20_000,
    // The workerd map-binary check builds dist-cf and starts Miniflare.
    hookTimeout: 120_000,
  },
});
