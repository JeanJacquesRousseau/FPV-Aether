import { expect, test } from "@playwright/test";

test("Cabarete shoreline shows water instead of collision terrain", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("location-selector").selectOption("cabarete");
  await expect(page.getByTestId("location-selector")).toHaveValue("cabarete");
  await page.waitForTimeout(2500);
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("osd")).toBeVisible();
  await page.waitForTimeout(1500);

  const pixels = await page.getByTestId("sim-canvas").evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    const ctx = copy.getContext("2d")!;
    ctx.drawImage(canvas, 0, 0);
    const data = ctx.getImageData(0, Math.floor(canvas.height * 0.45), canvas.width, Math.floor(canvas.height * 0.55)).data;
    let water = 0;
    let terrain = 0;
    let samples = 0;
    for (let i = 0; i < data.length; i += 16) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      samples += 1;
      const sky = Math.abs(r - 0x8e) < 18 && Math.abs(g - 0xb7) < 18 && Math.abs(b - 0xd8) < 18;
      if (sky) continue;
      if (b > r + 12 && b > g - 8 && b > 70) water += 1;
      if (g > r + 8 && g > b + 8 && g > 70) terrain += 1;
    }
    return { water, terrain, samples };
  });

  expect(pixels.water, JSON.stringify(pixels)).toBeGreaterThan(800);
});
