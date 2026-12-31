import { expect, test } from "@playwright/test";

test("shows a WebGL2 failure screen instead of a blank canvas", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type === "webgl2" || type === "webgl" || type === "experimental-webgl") return null;
      return original.call(this, type, ...(rest as []));
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await page.goto("/");
  const panel = page.getByTestId("graphics-panel");
  await expect(panel).toBeVisible();
  await expect(page.getByTestId("graphics-title")).toHaveText("WebGL2 is unavailable");
  await expect(panel).toContainText("hardware acceleration");
  await expect(page.getByTestId("graphics-reload")).toBeVisible();
  await expect(page.locator("#sim-canvas")).toBeVisible();
});

test("pauses on context loss and offers resume or reload after restore", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 180_000 }).toBe("true");
  await page.evaluate(() => {
    const canvas = document.getElementById("sim-canvas") as HTMLCanvasElement;
    const gl = canvas.getContext("webgl2");
    const ext = gl?.getExtension("WEBGL_lose_context");
    if (!ext) throw new Error("WEBGL_lose_context unavailable");
    (window as unknown as { __lose?: WEBGL_lose_context }).__lose = ext;
    ext.loseContext();
  });
  await expect(page.getByTestId("graphics-title")).toHaveText("Graphics context lost");
  await expect(page.getByTestId("graphics-reload")).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __lose?: WEBGL_lose_context }).__lose?.restoreContext();
  });
  await expect(page.getByTestId("graphics-title")).toHaveText("Graphics context restored");
  await expect(page.getByTestId("graphics-resume")).toBeVisible();
  await expect(page.getByTestId("graphics-reload")).toBeVisible();
  await page.getByTestId("graphics-resume").click();
  await expect(page.getByTestId("graphics-panel")).toBeHidden();
});
