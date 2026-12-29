import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts", "tests/unit/**/*.qa.test.ts"],
    setupFiles: ["tests/setup/resetInputState.ts"],
  },
});
