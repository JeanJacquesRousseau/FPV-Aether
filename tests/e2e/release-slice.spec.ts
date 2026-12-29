import { expect, test } from "@playwright/test";

test("default release menu offers only the DJI FPV Malecón slice", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("main-menu")).toBeVisible();
  await expect(page.getByTestId("release-summary")).toHaveText("DJI FPV · Puerto Plata Malecón · Calm & sunny");
  await expect(page.getByTestId("aircraft-selector").locator("option")).toHaveCount(1);
  await expect(page.getByTestId("aircraft-selector")).toHaveValue("dji-fpv");
  await expect(page.getByTestId("location-selector").locator("option")).toHaveCount(1);
  await expect(page.getByTestId("location-selector")).toHaveValue("puerto-plata");
  await expect(page.getByTestId("spawn-selector")).toHaveValue("pp-malecon");
  await expect(page.getByTestId("spawn-selector").locator("option")).toHaveCount(1);
  await expect(page.getByTestId("weather-toggle")).toBeHidden();
  await expect(page.getByTestId("slice-time")).toHaveValue("9");
});

test("dev flag restores the full catalog, maps, and weather", async ({ page }) => {
  await page.goto("/?dev=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await expect(page.getByTestId("release-summary")).toBeHidden();
  expect(await page.getByTestId("aircraft-selector").locator("option").count()).toBeGreaterThan(1);
  expect(await page.getByTestId("location-selector").locator("option").count()).toBeGreaterThan(1);
  await expect(page.getByTestId("weather-toggle")).toBeVisible();
});

test("Fly at the Malecón shows the OSD and FPV view", async ({ page }) => {
  const logs: string[] = [];
  page.on("console", (message) => logs.push(message.text()));
  await page.goto("/");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("osd")).toBeVisible();
  await expect(page.getByTestId("flight-bar")).toBeVisible();
  await expect.poll(async () => page.locator("#osd-alt").innerText()).toMatch(/ALT /);
  await expect.poll(() => logs.some((line) => line.includes("[spawn] pp-malecon") && line.includes("sampledTerrainM="))).toBe(true);
});
