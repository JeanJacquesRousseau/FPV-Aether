import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "osd-visual.spec.ts",
  globalTeardown: "./tests/e2e/globalTeardown.ts",
  fullyParallel: false,
  retries: 0,
  reporter: "list",
  snapshotPathTemplate: "tests/e2e/osd-baselines/{arg}{ext}",
  use: {
    trace: "off",
    launchOptions: {
      args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
    },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
