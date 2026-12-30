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
    // One dist-cf build so the Cloudflare Vitest files do not rebuild it in parallel.
    globalSetup: ["tests/setup/buildCf.ts"],
    // Map loads and chunk builds sit near Vitest's 5 s default on a busy runner.
    testTimeout: 20_000,
    hookTimeout: 120_000,
  },
});
