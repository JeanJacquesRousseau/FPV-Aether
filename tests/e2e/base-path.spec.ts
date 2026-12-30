import { spawn, type ChildProcess } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { extname, join, normalize } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const previewPort = 4187;
const previewOrigin = `http://127.0.0.1:${previewPort}`;
const distCf = join(process.cwd(), "dist-cf");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".webp": "image/webp",
  ".png": "image/png",
  ".glb": "model/gltf-binary",
  ".bin": "application/octet-stream",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

async function waitFor(url: string, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Prefixed static server did not start at ${url}`);
}

function startPrefixedServer(): Promise<Server> {
  const server = createServer((req, res) => {
    const host = req.headers.host ?? `127.0.0.1:${previewPort}`;
    const url = new URL(req.url ?? "/", `http://${host}`);
    if (url.pathname === "/fpv") {
      res.writeHead(301, { Location: "/fpv/" });
      res.end();
      return;
    }
    const relative = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
    const filePath = normalize(join(distCf, relative));
    if (!filePath.startsWith(distCf)) {
      res.writeHead(403);
      res.end();
      return;
    }
    const resolved = existsSync(filePath) && statSync(filePath).isDirectory() ? join(filePath, "index.html") : filePath;
    if (!existsSync(resolved) || statSync(resolved).isDirectory()) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "content-type": MIME[extname(resolved)] ?? "application/octet-stream" });
    createReadStream(resolved).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(previewPort, "127.0.0.1", () => resolve(server));
  });
}

async function nedDownM(page: Page): Promise<number> {
  const z = await page.evaluate(
    () => (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number } } }).__AETHER_DEBUG__?.position?.z,
  );
  return typeof z === "number" ? z : Number.NaN;
}

test.describe("cloudflare /fpv/ build", () => {
  test.describe.configure({ mode: "serial" });
  let server: Server | null = null;
  let build: ChildProcess | null = null;

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    build = spawn("npm", ["run", "build:cf"], { cwd: process.cwd(), stdio: "pipe" });
    const buildCode: number = await new Promise((resolve, reject) => {
      build?.on("error", reject);
      build?.on("exit", (code) => resolve(code ?? 1));
    });
    expect(buildCode).toBe(0);
    server = await startPrefixedServer();
    await waitFor(`${previewOrigin}/fpv/`, 30_000);
  });

  test.afterAll(() => {
    server?.close();
  });

  test("loads under /fpv/, reaches simReady, and takes off from the keyboard", async ({ page }) => {
    test.setTimeout(90_000);
    const errors: string[] = [];
    const missing: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("response", (response) => {
      if (response.status() === 404) missing.push(response.url());
    });

    await page.goto(`${previewOrigin}/fpv/?skipMenu=1`);
    await expect(page.getByTestId("main-menu")).toBeVisible();
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 30_000 }).toBe("true");
    expect(errors, errors.join("\n")).toEqual([]);
    expect(missing, missing.join("\n")).toEqual([]);

    const version = await page.request.get(`${previewOrigin}/fpv/version.json`);
    expect(version.ok()).toBe(true);
    const payload = (await version.json()) as { sha?: string; sourceSha?: string };
    expect(payload.sha ?? payload.sourceSha).toBeTruthy();

    const debug = await page.evaluate(
      () =>
        (window as unknown as { __AETHER_DEBUG__?: { baseUrl?: string; versionUrl?: string } }).__AETHER_DEBUG__,
    );
    expect(debug?.baseUrl).toBe("/fpv/");
    expect(debug?.versionUrl).toMatch(/\/fpv\/version\.json$/);

    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("osd")).toBeVisible();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("osd-rec")).toHaveText("REC");
    const startZ = await nedDownM(page);
    await page.keyboard.down("KeyR");
    await expect
      .poll(async () => {
        const z = await nedDownM(page);
        return startZ - z;
      }, { timeout: 15000 })
      .toBeGreaterThan(1.5);
    await page.keyboard.up("KeyR");
    expect(errors, errors.join("\n")).toEqual([]);
    expect(missing, missing.join("\n")).toEqual([]);
  });
});
