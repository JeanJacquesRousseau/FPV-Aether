import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { expect, test } from "@playwright/test";
import { startPreview, stopPreview } from "./previewProcess";

let port = 0;
let origin = "";

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not allocate a wrangler port"));
        return;
      }
      const chosen = address.port;
      server.close((error) => (error ? reject(error) : resolve(chosen)));
    });
    server.on("error", reject);
  });
}

async function waitFor(url: string, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Wrangler is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`wrangler dev did not start at ${url}`);
}

test.describe("cloudflare wrangler /fpv/", () => {
  test.describe.configure({ mode: "serial" });
  let server: ChildProcess | null = null;

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    const build = spawn("npm", ["run", "build:cf"], { cwd: process.cwd(), stdio: "pipe" });
    const buildCode: number = await new Promise((resolve, reject) => {
      build.on("error", reject);
      build.on("exit", (code) => resolve(code ?? 1));
    });
    expect(buildCode).toBe(0);
    port = await freePort();
    origin = `http://127.0.0.1:${port}`;
    server = startPreview(["wrangler", "dev", "--local", "--ip", "127.0.0.1", "--port", String(port)]);
    let wranglerLog = "";
    server.stderr?.on("data", (chunk) => {
      wranglerLog += String(chunk);
    });
    server.stdout?.on("data", (chunk) => {
      wranglerLog += String(chunk);
    });
    try {
      await waitFor(`${origin}/fpv/`, 60_000);
    } catch (error) {
      stopPreview(server);
      throw new Error(`${error instanceof Error ? error.message : error}\n${wranglerLog}`);
    }
  });

  test.afterAll(() => {
    stopPreview(server);
  });

  test("loads the Malecón promenade from wrangler, not the test field", async ({ page }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });

    await page.goto(`${origin}/fpv/`);
    await expect(page.getByTestId("main-menu")).toBeVisible();
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 30_000 }).toBe("true");
    await expect(page.getByTestId("spawn-selector")).toHaveValue("pp-malecon-promenade");

    const debug = await page.evaluate(
      () =>
        (window as unknown as { __AETHER_DEBUG__?: { geometryLocationId?: string; baseUrl?: string } }).__AETHER_DEBUG__,
    );
    expect(debug?.baseUrl).toBe("/fpv/");
    expect(debug?.geometryLocationId).toBe("puerto-plata");
    expect(errors.filter((text) => /magic mismatch|test field/i.test(text))).toEqual([]);
    expect(errors, errors.join("\n")).toEqual([]);

    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("osd")).toBeVisible();
    await expect(page.getByTestId("map-banner")).toBeHidden();
  });
});
