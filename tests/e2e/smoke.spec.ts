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
