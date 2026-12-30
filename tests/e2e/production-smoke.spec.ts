import { spawn, type ChildProcess } from "node:child_process";
import { expect, test } from "@playwright/test";

const previewPort = 4179;
const previewUrl = `http://127.0.0.1:${previewPort}`;

async function waitForPreview(url: string, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Preview is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Production preview did not start at ${url}`);
}

test("production release build starts, flies, and keeps the terrain lit", async ({ page }) => {
  test.setTimeout(180_000);
  const build = spawn("npm", ["run", "build"], { cwd: process.cwd(), stdio: "pipe" });
  const buildCode: number = await new Promise((resolve, reject) => {
    build.on("error", reject);
    build.on("exit", (code) => resolve(code ?? 1));
  });
  expect(buildCode).toBe(0);

  let preview: ChildProcess | null = null;
  try {
    preview = spawn(
      "npx",
      ["vite", "preview", "--host", "127.0.0.1", "--port", String(previewPort), "--strictPort", "--bypass-lock"],
      { cwd: process.cwd(), stdio: "pipe" },
    );
    await waitForPreview(previewUrl, 30_000);

    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });

    await page.goto(`${previewUrl}/?skipMenu=1`);
    await expect(page.getByTestId("main-menu")).toBeVisible();
    await expect(page.getByTestId("release-summary")).toHaveText("DJI FPV · Puerto Plata Malecón · Calm & sunny");
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    expect(errors, errors.join("\n")).toEqual([]);

    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("osd")).toBeVisible();
    await page.waitForTimeout(5000);
    expect(errors, errors.join("\n")).toEqual([]);

    const luminance = await page.getByTestId("sim-canvas").evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
      if (!gl) return 0;
      const width = canvas.width;
      const height = canvas.height;
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const x0 = Math.floor(width * 0.35);
      const x1 = Math.floor(width * 0.65);
      const y1 = Math.floor(height * 0.35);
      let sum = 0;
      let count = 0;
      for (let y = 0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const i = (y * width + x) * 4;
          sum += (0.2126 * pixels[i]! + 0.7152 * pixels[i + 1]! + 0.0722 * pixels[i + 2]!) / 255;
          count += 1;
        }
      }
      return count === 0 ? 0 : sum / count;
    });
    expect(luminance).toBeGreaterThan(0.1);
  } finally {
    preview?.kill("SIGTERM");
  }
});
