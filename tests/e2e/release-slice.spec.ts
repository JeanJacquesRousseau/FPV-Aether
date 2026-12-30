import { expect, test } from "@playwright/test";

test("default release menu offers only the DJI FPV Malecón slice", async ({ page }) => {
  await page.goto("/?skipMenu=1");
  await expect(page.getByTestId("main-menu")).toBeVisible();
  await expect(page.getByTestId("release-summary")).toHaveText("DJI FPV · Puerto Plata Malecón · Calm & sunny");
  await expect(page.getByTestId("aircraft-selector").locator("option")).toHaveCount(1);
  await expect(page.getByTestId("aircraft-selector")).toHaveValue("dji-fpv");
  await expect(page.getByTestId("location-selector").locator("option")).toHaveCount(1);
  await expect(page.getByTestId("location-selector")).toHaveValue("puerto-plata");
  await expect(page.getByTestId("spawn-selector")).toHaveValue("pp-malecon-promenade");
  await expect(page.getByTestId("spawn-selector").locator("option")).toHaveCount(3);
  await expect(page.getByTestId("spawn-selector").locator("option")).toHaveText([
    "Malecón promenade",
    "Malecón east curve",
    "Malecón west, toward the fort",
  ]);
  await expect(page.getByTestId("weather-toggle")).toBeHidden();
  await expect(page.getByTestId("slice-time")).toHaveValue(/9/);
});

test("dev flag restores the full catalog, maps, and weather", async ({ page }) => {
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await expect(page.getByTestId("release-summary")).toBeHidden();
  expect(await page.getByTestId("aircraft-selector").locator("option").count()).toBeGreaterThan(1);
  expect(await page.getByTestId("location-selector").locator("option").count()).toBeGreaterThan(1);
  await expect(page.getByTestId("weather-toggle")).toBeVisible();
});

test("default release profile makes zero Google requests", async ({ page }) => {
  const googleReqs: string[] = [];
  page.on("request", (request) => {
    if (/googleapis|google\.com|gstatic|cesium/i.test(request.url())) googleReqs.push(request.url());
  });
  await page.goto("/?skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await expect(page.getByTestId("google-toggle")).toHaveText("Photorealistic 3D (Google)");
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("osd")).toBeVisible();
  await page.waitForTimeout(1500);
  expect(googleReqs).toEqual([]);
});

test("Fly at the Malecón shows the OSD and FPV view", async ({ page }) => {
  const logs: string[] = [];
  page.on("console", (message) => logs.push(message.text()));
  await page.goto("/?skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("osd")).toBeVisible();
  await expect(page.getByTestId("flight-bar")).toBeVisible();
  await expect.poll(async () => page.locator("#osd-alt").innerText()).toMatch(/^H /);
  await expect(page.locator("#osd-mode")).toHaveText("N");
  await expect(page.getByTestId("osd-armed")).toHaveText("Motors locked");
  await page.getByTestId("flight-mode-selector-flight").selectOption("sport");
  await expect(page.locator("#osd-mode")).toHaveText("S");
  await page.getByTestId("flight-mode-selector-flight").selectOption("acro");
  await expect(page.locator("#osd-mode")).toHaveText("M");
  await page.keyboard.press("BracketRight");
  await expect(page.locator("#cam-uptilt")).toHaveValue("1");
  await expect.poll(() => logs.some((line) => line.includes("[spawn] pp-malecon-promenade") && line.includes("sampledTerrainM="))).toBe(true);
});
