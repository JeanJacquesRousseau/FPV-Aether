import base from "./playwright.config";
import { defineConfig } from "@playwright/test";
export default defineConfig({
  ...base,
  testDir: "tests/e2e",
  use: { ...base.use, baseURL: "http://127.0.0.1:5295" },
  webServer: { command: "npx vite --port 5295 --strictPort --host 127.0.0.1", url: "http://127.0.0.1:5295", reuseExistingServer: false, timeout: 120_000 },
});
