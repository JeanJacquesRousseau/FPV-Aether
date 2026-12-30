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
  await hook(page, "setArmed", true);
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(true);

  await expect(page.locator("#osd-signal")).toHaveAttribute("data-tone", "good");
  await expect(page.locator("#osd-signal .osd-signal-bar.is-on")).toHaveCount(5);

  await hook(page, "setLinkQuality", 0.3);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Weak signal");
  await expect(page.locator("#osd-signal")).toHaveAttribute("data-tone", "weak");

  await hook(page, "setLinkQuality", 0);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Signal lost. RTH");
  await expect(page.locator("#osd-signal")).toHaveAttribute("data-tone", "critical");
  await page.waitForTimeout(3700);
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { rthActive?: boolean } }).__AETHER_DEBUG__?.rthActive)).toBe(true);

  await hook(page, "setLinkQuality", 1);
  await expect(page.getByTestId("osd-prompt")).toHaveText(/RTH — press G to cancel/);
  await page.keyboard.press("KeyG");
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { rthActive?: boolean } }).__AETHER_DEBUG__?.rthActive)).toBe(false);

  const before = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { x: number; y: number } } }).__AETHER_DEBUG__?.position);
  await page.keyboard.down("KeyW");
  await page.waitForTimeout(800);
  await page.keyboard.up("KeyW");
  const after = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { x: number; y: number }; armed?: boolean } }).__AETHER_DEBUG__);
  expect(after?.armed).toBe(true);
  const moved = Math.hypot((after?.position?.x ?? 0) - (before?.x ?? 0), (after?.position?.y ?? 0) - (before?.y ?? 0));
  expect(moved).toBeGreaterThan(0.4);
});
