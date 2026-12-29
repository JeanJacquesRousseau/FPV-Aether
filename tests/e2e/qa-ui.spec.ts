import { expect, test } from "@playwright/test";

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
]) {
  test(`F2: Settings controls are clickable over the menu at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    await page.getByTestId("settings-toggle").click();
    await expect(page.locator("#settings-panel")).toBeVisible();
    await page.locator("#cal-bind").click();
    await page.locator("#cal-start").click();
    await page.locator('input[data-axis="roll"][data-field="invert"]').click();
    await expect(page.locator('input[data-axis="roll"][data-field="invert"]')).toBeChecked();
    await page.locator("#save-keys").click();
    await page.locator("#restore-defaults").click();
  });
}

test("F8: prompts to connect a controller when none is present", async ({ page }) => {
  await page.goto("/");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await expect(page.getByTestId("input-hint")).toContainText("CONNECT CONTROLLER / PRESS ANY BUTTON");
});

test("F9: starts when localStorage throws SecurityError", async ({ page }) => {
  await page.addInitScript(() => {
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get: blocked,
    });
  });
  await page.goto("/");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await expect(page.getByTestId("storage-notice")).toContainText("Settings won't be saved");
  await expect(page.getByTestId("main-menu")).toBeVisible();
});
