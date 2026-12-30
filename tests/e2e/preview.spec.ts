import { expect, test } from "@playwright/test";

test("selection preview stays visible beside the menu at 1280x800", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");

  const aircraft = page.getByTestId("aircraft-selector");
  for (const id of ["generic-5-freestyle", "betafpv-air65", "dji-mini-3"]) {
    await aircraft.selectOption(id);
    await page.waitForTimeout(200);
    const card = page.locator(".menu-card");
    const box = await card.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x + box!.width).toBeLessThan(640);

    const hit = await page.evaluate(() => {
      const element = document.elementFromPoint(640, 400);
      return {
        tag: element?.tagName ?? "",
        testId: element instanceof HTMLElement ? element.dataset.testid ?? "" : "",
        inMenu: Boolean(element?.closest("#menu")),
      };
    });
    expect(hit.inMenu).toBe(false);
    expect(hit.tag).toBe("CANVAS");

    const sample = await page.getByTestId("sim-canvas").evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
      if (!gl) return { distinct: 0 };
      const pixels = new Uint8Array(4 * 40 * 40);
      const x = Math.floor(canvas.width / 2) - 20;
      const y = Math.floor(canvas.height / 2) - 20;
      gl.readPixels(x, y, 40, 40, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const colors = new Set<string>();
      for (let i = 0; i < pixels.length; i += 4) {
        colors.add(`${pixels[i]},${pixels[i + 1]},${pixels[i + 2]}`);
      }
      return { distinct: colors.size };
    });
    expect(sample.distinct).toBeGreaterThan(3);
  }
});
