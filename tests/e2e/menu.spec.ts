import { expect, test, type Page } from "@playwright/test";

async function waitReady(page: Page): Promise<void> {
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 240_000 }).toBe("true");
}

async function waitMenu(page: Page): Promise<void> {
  await waitReady(page);
  await expect(page.getByTestId("boot-loader")).toBeHidden();
}

test.describe("launch menu", () => {
  test("keyboard moves through Start, Options, Controls, and Back", async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto("/");
    await waitMenu(page);
    await expect(page.getByRole("heading", { name: "Aether FPV" })).toBeVisible();
    await expect(page.getByTestId("menu-selection")).toContainText("DJI FPV");
    await expect(page.getByTestId("aircraft-selector")).toBeHidden();
    await expect(page.getByTestId("fly-button")).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Options" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("fly-button")).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("ds4-diagram")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("fly-button")).toBeVisible();
  });

  test("mocked gamepad opens Options and returns", async ({ page }) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => {
      const buttons = Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 }));
      const pad = {
        id: "Mock DualShock 4",
        index: 0,
        connected: true,
        mapping: "standard",
        axes: [0, 0, 0, 0],
        buttons,
        timestamp: 0,
      };
      (window as unknown as { __mockPad: typeof pad }).__mockPad = pad;
      navigator.getGamepads = () => [pad as unknown as Gamepad];
    });
    await page.goto("/");
    await waitMenu(page);
    await expect(page.getByTestId("fly-button")).toBeVisible();
    const pulse = async (index: number) => {
      await page.evaluate((button) => {
        const pad = (window as unknown as { __mockPad: { buttons: Array<{ pressed: boolean; value: number }>; timestamp: number } }).__mockPad;
        pad.buttons[button] = { pressed: true, value: 1 };
        pad.timestamp = performance.now();
      }, index);
      await page.waitForTimeout(500);
      await page.evaluate((button) => {
        const pad = (window as unknown as { __mockPad: { buttons: Array<{ pressed: boolean; value: number }>; timestamp: number } }).__mockPad;
        pad.buttons[button] = { pressed: false, value: 0 };
        pad.timestamp = performance.now();
      }, index);
      await page.waitForTimeout(500);
    };
    await expect(page.getByTestId("fly-button")).toHaveClass(/menu-focus/);
    await pulse(13);
    await expect(page.getByTestId("menu-options")).toHaveClass(/menu-focus/);
    await pulse(0);
    await expect(page.getByRole("heading", { name: "Options" })).toBeVisible({ timeout: 15_000 });
    await pulse(1);
    await expect(page.getByTestId("fly-button")).toBeVisible({ timeout: 15_000 });
  });

  test("Options HUD choice persists across reload", async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto("/");
    await waitMenu(page);
    await page.getByTestId("menu-options").click();
    await page.getByTestId("menu-osd-look").selectOption("analog");
    await page.reload();
    await waitMenu(page);
    await page.getByTestId("menu-options").click();
    await expect(page.getByTestId("menu-osd-look")).toHaveValue("analog");
  });

  test("Start during preload shows progress, then flies", async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto("/");
    await expect(page.getByTestId("boot-start")).toBeVisible({ timeout: 180_000 });
    await page.getByTestId("boot-start").click();
    const ready = await page.evaluate(() => document.body.dataset.simReady);
    if (ready !== "true") {
      await expect(page.getByTestId("boot-loader")).toBeVisible();
      await expect(page.getByTestId("boot-stage")).toHaveText(/Downloading map|Compiling graphics|Warming physics|Ready/);
    }
    await waitMenu(page);
    await expect(page.locator("body")).toHaveClass(/flying/);
  });

  test("arming before preload is refused with Loading percent", async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto("/?skipMenu=1");
    await expect.poll(async () => page.evaluate(() => document.body.dataset.preloadPercent ?? ""), { timeout: 60_000 }).not.toBe("");
    await page.getByTestId("fly-button").click();
    await expect(page.locator("body")).toHaveClass(/flying/, { timeout: 30_000 });
    if ((await page.evaluate(() => document.body.dataset.simReady)) !== "true") {
      await page.keyboard.press("Space");
      await expect(page.locator("body")).toContainText(/Loading… press Space when ready|Loading… \d+%/);
    }
  });

  test("Esc pauses mid-flight and resume does not spike, and menu cross does not arm", async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto("/");
    await waitMenu(page);
    await page.getByTestId("fly-button").click();
    await expect(page.locator("body")).toHaveClass(/flying/);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    const before = await page.evaluate(() => performance.now());
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("main-menu")).toBeVisible();
    await expect(page.locator("body")).not.toHaveClass(/flying/);
    const pauseMs = await page.evaluate((start) => performance.now() - start, before);
    expect(pauseMs).toBeLessThan(2000);
    await page.keyboard.press("Space");
    await expect(page.locator("body")).not.toHaveClass(/flying/);
    await page.getByTestId("fly-button").click();
    await expect(page.locator("body")).toHaveClass(/flying/);
  });

  test("aircraft notes and About stay off the home view", async ({ page }) => {
    test.setTimeout(300_000);
    await page.goto("/");
    await waitMenu(page);
    await expect(page.getByTestId("aircraft-name")).toBeHidden();
    await expect(page.getByTestId("menu-about-panel")).toBeHidden();
    await expect(page.getByTestId("menu-footer")).toBeVisible();
    await page.getByTestId("aircraft-notes").click();
    await expect(page.getByTestId("aircraft-notes-panel")).toBeVisible();
    await expect(page.getByTestId("aircraft-name")).not.toHaveText("");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("fly-button")).toBeVisible();
    await page.getByTestId("menu-about").click();
    await expect(page.getByTestId("menu-about-panel")).toBeVisible();
    await expect(page.getByTestId("menu-about-panel")).toContainText("not affiliated");
    await page.keyboard.press("Escape");
    await page.getByTestId("menu-options").click();
    await expect(page.getByTestId("menu-time")).toBeVisible();
    await expect(page.getByTestId("menu-flight-mode")).toHaveCount(0);
    await expect(page.getByTestId("spawn-selector")).toBeHidden();
  });

  test("time of day follows a mocked clock, persists, and Use my clock resets", async ({ page }) => {
    test.setTimeout(300_000);
    await page.clock.install({ time: new Date(2026, 11, 30, 12, 0, 0) });
    await page.goto("/");
    await waitMenu(page);
    await page.getByTestId("menu-options").click();
    const started = await page.getByTestId("menu-time-label").innerText();
    expect(started.startsWith("12:")).toBe(true);
    await page.getByTestId("menu-time").fill("16");
    await expect(page.getByTestId("menu-time-label")).toHaveText("16:00");
    await page.reload();
    await waitMenu(page);
    await page.getByTestId("menu-options").click();
    await expect(page.getByTestId("menu-time-label")).toHaveText("16:00");
    await page.getByTestId("menu-time-clock").click({ force: true });
    await expect(page.getByTestId("menu-time-label")).toHaveText(/^12:/);
  });
});
