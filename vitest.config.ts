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
  },
});
