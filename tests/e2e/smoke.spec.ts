import { expect, test } from "@playwright/test";

test("Aether FPV loads, renders, and selectors work without console errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });

  await page.goto("/?dev=1&skipMenu=1");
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
  await aircraft.selectOption("generic-tiny-whoop");
  await expect(page.getByTestId("aircraft-name")).toContainText("Tiny Whoop");
  await expect(page.getByTestId("aircraft-selector").locator("option")).toHaveCount(22);
  await expect(aircraft).toHaveValue("generic-tiny-whoop");

  const location = page.getByTestId("location-selector");
  await location.selectOption("cabarete");
  await expect(location).toHaveValue("cabarete");
  await expect(page.getByTestId("map-banner")).toBeHidden();
  await expect(page.getByTestId("attribution")).toContainText("OpenStreetMap");
  await expect(page.getByTestId("google-toggle")).toBeDisabled();
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("osd")).toBeVisible();
  await expect.poll(async () => page.locator("#osd-alt").innerText()).toMatch(/^H /);
  await page.waitForTimeout(800);
  const sky = await canvas.evaluate((element) => {
    const canvasElement = element as HTMLCanvasElement;
    const copy = document.createElement("canvas");
    copy.width = canvasElement.width;
    copy.height = canvasElement.height;
    const ctx = copy.getContext("2d");
    if (!ctx) return 1;
    ctx.drawImage(canvasElement, 0, 0);
    const data = ctx.getImageData(0, Math.floor(copy.height * 0.6), copy.width, Math.floor(copy.height * 0.4)).data;
    let skyPixels = 0;
    let samples = 0;
    for (let i = 0; i < data.length; i += 16) {
      samples += 1;
      if (Math.abs(data[i]! - 0x8e) < 12 && Math.abs(data[i + 1]! - 0xb7) < 12 && Math.abs(data[i + 2]! - 0xd8) < 12) skyPixels += 1;
    }
    return skyPixels / samples;
  });
  expect(sky).toBeLessThan(0.7);
  const overlap = await page.evaluate(() => {
    const attribution = document.querySelector("[data-testid=attribution]")!.getBoundingClientRect();
    const hits = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const osd = document.querySelector("[data-testid=osd]")!;
    for (const child of osd.querySelectorAll("*")) {
      if (hits(attribution, child.getBoundingClientRect())) return true;
    }
    for (const selector of ["[data-testid=input-hint]", "[data-testid=storage-notice]"]) {
      const node = document.querySelector(selector);
      if (node && !node.classList.contains("hidden") && hits(attribution, node.getBoundingClientRect())) return true;
    }
    return false;
  });
  expect(overlap).toBe(false);
  await page.getByTestId("menu-toggle").click();

  await location.selectOption("mtl-olympic-stadium");
  await expect(location).toHaveValue("mtl-olympic-stadium");
  await expect(page.getByTestId("attribution")).toContainText("Ville de Montréal");

  await location.selectOption("test-field");
  await expect(location).toHaveValue("test-field");
  await expect(page.getByTestId("map-banner")).toBeHidden();

  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("flight-bar")).toBeVisible();
  await expect(page.getByTestId("map-banner")).toBeHidden();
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

  await page.goto("/?dev=1&skipMenu=1");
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
  await page.evaluate(() => {
    (window as unknown as { __AETHER_TEST__?: { advance: (seconds: number) => number } }).__AETHER_TEST__?.advance(3.05);
  });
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
