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
  await aircraft.selectOption("generic-tiny-whoop");
  await expect(page.getByTestId("aircraft-name")).toContainText("Tiny Whoop");
  await expect(page.getByTestId("aircraft-selector").locator("option")).toHaveCount(22);
  await expect(aircraft).toHaveValue("generic-tiny-whoop");

  const location = page.getByTestId("location-selector");
  await location.selectOption("cabarete");
  await expect(location).toHaveValue("cabarete");
  await expect(page.getByTestId("map-banner")).toBeHidden();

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
