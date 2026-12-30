import { defineConfig, devices } from "@playwright/test";

const port = process.env.CI ? 5273 : 5173;

export default defineConfig({
  testDir: "tests/e2e",
  testIgnore: ["**/osd-visual.spec.ts"],
  globalTeardown: "./tests/e2e/globalTeardown.ts",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "on-first-retry",
    launchOptions: {
      args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
    },
  },
  webServer: {
    command: process.env.CI ? `npx vite --port ${port} --strictPort --host 127.0.0.1` : "npm run dev",
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
