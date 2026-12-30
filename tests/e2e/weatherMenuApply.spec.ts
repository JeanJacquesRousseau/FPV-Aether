import { expect, test, type Page } from "@playwright/test";

type Debug = {
  timeS: number;
  presetId: string;
  weatherPresetId: string;
  windNed: { x: number; y: number; z: number };
  flying?: boolean;
};

const debug = (page: Page) =>
  page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: Debug }).__AETHER_DEBUG__);

test("F5-19: menu Apply is instant and F5-18 reset keeps the saved preset", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/?dev=1&test=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("location-selector").selectOption("puerto-plata");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("weather-toggle").click();
  await expect(page.getByTestId("weather-panel")).toBeVisible();
  await page.getByTestId("weather-preset-calm").click();
  await page.getByTestId("weather-apply").click();
  await expect(page.getByTestId("weather-panel")).toBeHidden();
  await expect.poll(async () => (await debug(page))?.weatherPresetId).toBe("calm");
  await expect.poll(async () => (await debug(page))?.presetId).toBe("calm");

  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("flight-bar")).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { __AETHER_TEST__?: { advance: (seconds: number) => number } }).__AETHER_TEST__?.advance(0.5);
  });
  const flying = await debug(page);
  expect(flying?.presetId).toBe("calm");
  expect(flying?.weatherPresetId).toBe("calm");
  expect(Math.hypot(flying!.windNed.x, flying!.windNed.y, flying!.windNed.z)).toBeLessThan(0.2);

  await page.keyboard.press("Backspace");
  await expect.poll(async () => (await debug(page))?.presetId).toBe("calm");
  expect((await debug(page))?.weatherPresetId).toBe("calm");
});
