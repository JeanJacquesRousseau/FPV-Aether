import { expect, test, type Page } from "@playwright/test";

async function hook<T>(page: Page, fn: string, arg?: unknown): Promise<T> {
  return page.evaluate(
    ({ fn, arg }) => {
      const api = (window as unknown as { __aetherTest?: Record<string, (value?: unknown) => unknown> }).__aetherTest;
      return api?.[fn]?.(arg) as T;
    },
    { fn, arg },
  );
}

test("link quality HUD, failsafe RTH, restore, and cancel", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?test=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("osd")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("osd-rec")).toHaveText("REC");
  const groundZ = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number } } }).__AETHER_DEBUG__?.position?.z ?? 0);
  await page.keyboard.down("KeyR");
  await expect.poll(async () => {
    const z = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number } } }).__AETHER_DEBUG__?.position?.z ?? 0);
    return groundZ - z;
  }, { timeout: 15000 }).toBeGreaterThan(2);
  await page.keyboard.up("KeyR");
  const start = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { x: number; y: number } } }).__AETHER_DEBUG__?.position);
  await page.keyboard.down("KeyW");
  await expect.poll(async () => {
    const pos = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { x: number; y: number } } }).__AETHER_DEBUG__?.position);
    if (!pos || !start) return 0;
    return Math.hypot(pos.x - start.x, pos.y - start.y);
  }, { timeout: 15000 }).toBeGreaterThan(12);
  await page.keyboard.up("KeyW");

  await expect(page.locator("#osd-signal")).toHaveAttribute("data-tone", "good");
  await expect(page.locator("#osd-signal")).toHaveAttribute("data-bars", "4");

  await hook(page, "setLinkQuality", 0.3);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Weak signal");
  await expect(page.locator("#osd-signal")).toHaveAttribute("data-tone", "weak");

  await hook(page, "setLinkQuality", 0);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Signal lost. RTH");
  await expect(page.locator("#osd-signal")).toHaveAttribute("data-tone", "critical");
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { rthActive?: boolean } }).__AETHER_DEBUG__?.rthActive), { timeout: 8000 }).toBe(true);

  await hook(page, "setLinkQuality", 1);
  await expect(page.getByTestId("osd-prompt")).toHaveText(/Signal restored — press G to cancel RTH/);
  await page.keyboard.press("KeyG");
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { rthActive?: boolean } }).__AETHER_DEBUG__?.rthActive)).toBe(false);

  const before = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number } } }).__AETHER_DEBUG__?.position?.z ?? 0);
  await page.keyboard.down("KeyR");
  await expect.poll(async () => {
    const z = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number } } }).__AETHER_DEBUG__?.position?.z ?? 0);
    return before - z;
  }, { timeout: 8000 }).toBeGreaterThan(0.6);
  await page.keyboard.up("KeyR");
  const armed = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed);
  expect(armed).toBe(true);
});
