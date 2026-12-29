import { expect, test } from "@playwright/test";

test("Aether FPV loads, renders, and selectors work without console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await page.goto("/");
  await expect(page).toHaveTitle("Aether FPV");
  await expect(page.getByTestId("main-menu")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Aether FPV" })).toBeVisible();

  const canvas = page.getByTestId("sim-canvas");
  await expect(canvas).toBeVisible();
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");

  const rendered = await canvas.evaluate((element) => {
    const canvasElement = element as HTMLCanvasElement;
    const gl = canvasElement.getContext("webgl2") ?? canvasElement.getContext("webgl");
    return {
      width: canvasElement.width,
      height: canvasElement.height,
      hasContext: gl !== null,
    };
  });
  expect(rendered.width).toBeGreaterThan(0);
  expect(rendered.height).toBeGreaterThan(0);
  expect(rendered.hasContext).toBe(true);

  const aircraft = page.getByTestId("aircraft-selector");
  await aircraft.selectOption("tinywhoop-65mm");
  await expect(page.getByTestId("aircraft-name")).toContainText("PLACEHOLDER");
  await expect(aircraft).toHaveValue("tinywhoop-65mm");

  const location = page.getByTestId("location-selector");
  await location.selectOption("cabarete");
  await expect(location).toHaveValue("cabarete");
  await expect(page.getByTestId("map-banner")).toBeHidden();
  await expect(page.getByTestId("attribution")).toContainText("OpenStreetMap");
  await expect(page.getByTestId("google-toggle")).toBeDisabled();

  await location.selectOption("mtl-olympic-stadium");
  await expect(location).toHaveValue("mtl-olympic-stadium");
  await expect(page.getByTestId("attribution")).toContainText("Ville de Montréal");

  await location.selectOption("test-field");
  await expect(location).toHaveValue("test-field");
  await expect(page.getByTestId("map-banner")).toBeHidden();

  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("flight-bar")).toBeVisible();
  await expect(page.getByTestId("osd")).toBeVisible();
  await expect(page.getByTestId("crosshair")).toBeVisible();

  expect(errors, errors.join("\n")).toEqual([]);
});

test("weather menu opens from a mocked DualShock 4 and switches presets", async ({ page }) => {
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = {
      id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
      index: 0,
      connected: true,
      mapping: "standard",
      timestamp: 1,
      axes: [0, 0, 0, 0],
      buttons,
    };
    (window as unknown as { __mockPad: typeof pad }).__mockPad = pad;
    navigator.getGamepads = () => [pad as unknown as Gamepad];
  });

  await page.goto("/");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("flight-bar")).toBeVisible();

  await page.evaluate(() => {
    const pad = (window as unknown as { __mockPad: { buttons: Array<{ pressed: boolean; value: number }>; timestamp: number } }).__mockPad;
    pad.buttons[9]!.pressed = true;
    pad.buttons[9]!.value = 1;
    pad.timestamp += 1;
  });
  await expect(page.getByTestId("weather-panel")).toBeVisible();
  await page.evaluate(() => {
    const pad = (window as unknown as { __mockPad: { buttons: Array<{ pressed: boolean; value: number }>; timestamp: number } }).__mockPad;
    pad.buttons[9]!.pressed = false;
    pad.buttons[9]!.value = 0;
    pad.timestamp += 1;
  });

  await page.getByTestId("weather-preset-rain").click();
  await expect(page.getByTestId("weather-summary")).toContainText("Rain");
  await page.getByTestId("weather-apply").click();
  await expect(page.getByTestId("weather-panel")).toBeHidden();
  await expect.poll(async () => page.evaluate(() => {
    const debug = (window as unknown as { __AETHER_DEBUG__?: { presetId?: string; lightingOwner?: string; paused?: boolean } }).__AETHER_DEBUG__;
    return debug?.presetId;
  })).toBe("rain");
  const lighting = await page.evaluate(() => {
    const debug = (window as unknown as { __AETHER_DEBUG__?: { lightingOwner?: string; worldLightCount?: number; physicsHz?: number } }).__AETHER_DEBUG__;
    return debug;
  });
  expect(lighting?.lightingOwner).toBe("environment");
  expect(lighting?.worldLightCount).toBe(0);
  expect(lighting?.physicsHz).toBe(1000);
});
