import { expect, test } from "@playwright/test";
import { expectLocationReady, expectSimReady, expectWorldReady } from "./simReady";

test("a Google error banner stays visible across later frames", async ({ page }) => {
  await page.route(/googleapis\.com|google\.com\/maps/, async (route) => {
    await route.fulfill({ status: 403, body: "mocked google failure" });
  });
  await page.goto("/?dev=1");
  await expectSimReady(page);
  await page.getByTestId("location-selector").selectOption("mtl-olympic-stadium");
  await expectLocationReady(page, "mtl-olympic-stadium");
  await page.getByTestId("settings-toggle").click();
  await page.locator("#google-key").fill("test-google-key");
  await page.locator("#save-keys").click();
  await expectWorldReady(page);
  await expectLocationReady(page, "mtl-olympic-stadium");
  await page.getByTestId("settings-toggle").click();
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("google-toggle")).toBeEnabled();
  await page.getByTestId("google-toggle").click();
  await expect(page.getByTestId("map-banner")).toBeVisible({ timeout: 15_000 });
  const text = await page.getByTestId("map-banner").innerText();
  expect(text.length).toBeGreaterThan(0);
  await expect
    .poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 5_000 })
    .toBe("true");
  await expect(page.getByTestId("map-banner")).toBeVisible();
  await expect(page.getByTestId("map-banner")).toHaveText(text);
});
