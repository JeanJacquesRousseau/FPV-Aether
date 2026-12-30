import { expect, test } from "@playwright/test";

test("H stays within 0.2 m after takeoff and landing on the same spot", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 180_000 }).toBe("true");
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("osd")).toBeVisible();
  await page.keyboard.press("Space");
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(true);
  const startZ = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number } } }).__AETHER_DEBUG__?.position?.z ?? 0);
  await page.keyboard.down("KeyR");
  await expect.poll(async () => page.evaluate((start) => {
    const z = (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number } } }).__AETHER_DEBUG__?.position?.z ?? 0;
    return start - z;
  }, startZ), { timeout: 20_000 }).toBeGreaterThan(1.8);
  await page.keyboard.up("KeyR");
  await page.keyboard.down("KeyF");
  await expect.poll(async () => page.evaluate((start) => {
    const z = (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number } } }).__AETHER_DEBUG__?.position?.z ?? 0;
    return start - z;
  }, startZ), { timeout: 20_000 }).toBeLessThan(0.25);
  await page.keyboard.up("KeyF");
  await page.waitForTimeout(800);
  const heightText = await page.locator("#osd-alt").innerText();
  const heightM = Number(heightText.replace(/[^0-9.-]/g, ""));
  expect(Math.abs(heightM)).toBeLessThanOrEqual(0.2);
});
