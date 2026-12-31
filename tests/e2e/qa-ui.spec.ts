import { expect, test } from "@playwright/test";
import { expectLocationReady, expectSimReady } from "./simReady";

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
]) {
  test(`F2: Settings controls are clickable over the menu at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?dev=1&skipMenu=1");
    await expectSimReady(page);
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

for (const viewport of [
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
]) {
  test(`F22: Settings stays clickable under banners at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?dev=1&skipMenu=1");
    await expectSimReady(page);
    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("input-hint")).toBeVisible();
    await page.locator("#settings-toggle-flight").click();
    await expect(page.locator("#settings-panel")).toBeVisible();
    await expect(page.getByTestId("input-hint")).toBeHidden();
    await page.locator("#settings-panel").evaluate((panel) => {
      panel.scrollTop = panel.scrollHeight;
    });
    await page.locator("#restore-defaults").click();
    await page.locator('input[data-axis="throttle"][data-field="deadzone"]').click();
    await page.locator('input[data-axis="throttle"][data-field="expo"]').click();
    await page.locator("#btn-debug").click();
    await page.locator("#cal-center").click();
    await page.locator("#cal-range").click();
    await page.locator("#cal-save").click();
  });
}

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`OSD stays clear of banners and the flight bar at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    // Puerto Plata reload plus the first flight frames can exceed the default 30 s on a 1-worker software GL runner.
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    await page.goto("/?dev=1&skipMenu=1");
    await expectSimReady(page);
    await page.getByTestId("location-selector").selectOption("puerto-plata");
    await expectLocationReady(page, "puerto-plata");
    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("osd")).toBeVisible();
    await expect(page.getByTestId("flight-bar")).toBeVisible();
    await expect(page.getByTestId("osd-armed")).toBeVisible();
    await expect(page.getByTestId("input-hint")).toBeVisible();
    await expect(page.getByTestId("input-hint")).toContainText("Connect controller");
    // One snapshot. Per-element Playwright waits stall for tens of seconds while the flight loop owns the main thread.
    const layout = await page.evaluate(() => {
      const box = (el: Element | null) => {
        if (!el) return null;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") return null;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return null;
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      };
      const ids = ["osd-armed", "osd-mode", "osd-timer", "osd-alt", "osd-battery"];
      const blockerIds = ["flight-bar", "input-hint", "map-banner", "storage-notice", "status-line"];
      return {
        parts: ids.map((id) => ({ id, box: box(document.getElementById(id)) })),
        blockers: blockerIds.map((id) => ({ id, box: box(document.querySelector(`[data-testid="${id}"]`) ?? document.getElementById(id)) })),
      };
    });
    const hintBox = layout.blockers.find((item) => item.id === "input-hint")?.box ?? null;
    const mapBox = layout.blockers.find((item) => item.id === "map-banner")?.box ?? null;
    expect(hintBox, "controller toast missing").not.toBeNull();
    if (mapBox && hintBox) {
      expect(overlaps(mapBox, hintBox), "map banner overlaps the controller toast").toBe(false);
    }
    for (const part of layout.parts) {
      expect(part.box, `${part.id} missing`).not.toBeNull();
      for (const blocker of layout.blockers) {
        if (!blocker.box || !part.box) continue;
        expect(overlaps(part.box, blocker.box), `${part.id} overlaps ${blocker.id}`).toBe(false);
      }
    }
  });
}

test("F8: prompts to connect a controller when none is present", async ({ page }) => {
  await page.goto("/?dev=1&skipMenu=1");
  await expectSimReady(page);
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("input-hint")).toContainText("Connect controller");
});

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`F32: menu shows the controller prompt at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?dev=1&skipMenu=1");
    await expectSimReady(page);
    const status = page.getByTestId("menu-input-status");
    await expect(status).toBeVisible();
    await expect(status).toContainText("CONNECT CONTROLLER / PRESS ANY BUTTON");
    const statusBox = await status.boundingBox();
    const flyBox = await page.getByTestId("fly-button").boundingBox();
    expect(statusBox && flyBox && statusBox.y + statusBox.height <= flyBox.y + 1).toBeTruthy();
  });
}

test("F32: menu shows Gamepad API unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: undefined });
  });
  await page.goto("/?dev=1&skipMenu=1");
  await expectSimReady(page);
  await expect(page.getByTestId("menu-input-status")).toContainText("GAMEPAD API UNAVAILABLE");
});

test("F37: Bind axes prompt advances as the wizard observes each axis", async ({ page }) => {
  await page.addInitScript(() => {
    const pad = {
      id: "054c-09cc-Wireless Controller",
      index: 0,
      connected: true,
      mapping: "",
      timestamp: 1,
      axes: [0, 0, -1, 0, 0, 0],
      buttons: Array.from({ length: 4 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    Object.defineProperty(navigator, "getGamepads", {
      configurable: true,
      value: () => [pad],
    });
    (window as unknown as { __pad: typeof pad }).__pad = pad;
  });
  await page.goto("/?dev=1&skipMenu=1");
  await expectSimReady(page);
  await page.getByTestId("fly-button").click();
  await page.locator("#settings-toggle-flight").click();
  await page.locator("#cal-bind").click();
  await expect(page.locator("#cal-status")).toContainText("yaw fully right");

  const move = async (axes: number[]) => {
    await page.evaluate((next) => {
      const pad = (window as unknown as { __pad: { axes: number[]; timestamp: number } }).__pad;
      pad.axes = next;
      pad.timestamp += 1;
    }, axes);
  };

  await move([1, 0, -1, 0, 0, 0]);
  await expect(page.locator("#cal-status")).toContainText("Return sticks to center");
  await move([0, 0, -1, 0, 0, 0]);
  await expect(page.locator("#cal-status")).toContainText("throttle fully up");
  await move([0, -1, -1, 0, 0, 0]);
  await expect(page.locator("#cal-status")).toContainText("Return sticks to center");
  await move([0, 0, -1, 0, 0, 0]);
  await expect(page.locator("#cal-status")).toContainText("roll fully right");
  await move([0, 0, -1, 1, 0, 0]);
  await expect(page.locator("#cal-status")).toContainText("Return sticks to center");
  await move([0, 0, -1, 0, 0, 0]);
  await expect(page.locator("#cal-status")).toContainText("pitch fully back");
  await move([0, 0, -1, 0, -1, 0]);
  await expect(page.locator("#cal-status")).toContainText("Capture center");
});

for (const viewport of [
  { width: 844, height: 390 },
  { width: 390, height: 844 },
]) {
  test(`Settings Close stays visible at ${viewport.width}x${viewport.height} after resize`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?dev=1&skipMenu=1");
    await expectSimReady(page);
    await page.getByTestId("aircraft-selector").selectOption("dji-avata-2");
    await page.getByTestId("settings-toggle").click();
    await page.setViewportSize(viewport);
    const close = page.locator("#settings-close");
    await expect(close).toBeVisible();
    const box = await close.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
  });
}

test("F29: map banner stays hidden while Settings or the menu is open", async ({ page }) => {
  // Same Puerto Plata startup path as the OSD layout checks; 30 s is too short on a 1-worker runner.
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?dev=1&skipMenu=1");
  await expectSimReady(page);
  await page.getByTestId("location-selector").selectOption("puerto-plata");
  await expectLocationReady(page, "puerto-plata");
  await expect(page.getByTestId("map-banner")).toBeHidden();
  await page.getByTestId("settings-toggle").click();
  await expect(page.locator("#settings-panel")).toBeVisible();
  await expect(page.getByTestId("map-banner")).toBeHidden();
  await page.locator("#settings-panel").evaluate((panel) => {
    panel.scrollTop = panel.scrollHeight;
  });
  await page.locator('input[data-axis="throttle"][data-field="deadzone"]').click();
  await page.locator("#btn-arm").click();
  await page.locator("#cal-save").click();
  await page.locator("#settings-close").click();
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("map-banner")).toBeHidden();
  await expect(page.getByTestId("input-hint")).toBeVisible();
  await expect(page.getByTestId("input-hint")).toContainText("Connect controller");
  await page.locator("#settings-toggle-flight").click();
  await expect(page.getByTestId("input-hint")).toBeHidden();
  await expect(page.getByTestId("map-banner")).toBeHidden();
});

for (const viewport of [
  { width: 844, height: 390 },
  { width: 320, height: 568 },
  { width: 568, height: 320 },
  { width: 320, height: 240 },
  { width: 240, height: 160 },
]) {
  test(`F39: Settings Close stays in view at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?skipMenu=1");
    await expectSimReady(page);
    await page.locator("#menu").evaluate((menu) => {
      menu.scrollTop = menu.scrollHeight;
    });
    await page.evaluate(() => {
      document.documentElement.scrollTop = 97;
      document.body.scrollTop = 97;
    });
    await page.getByTestId("settings-toggle").click();
    const close = page.locator("#settings-close");
    await expect(close).toBeVisible();
    const box = await close.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
  });
}

for (const viewport of [
  { width: 844, height: 390 },
  { width: 320, height: 568 },
  { width: 568, height: 320 },
  { width: 320, height: 240 },
  { width: 240, height: 160 },
]) {
  test(`F3-30: menu controller status stays visible at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?skipMenu=1");
    await expectSimReady(page);
    const status = page.getByTestId("menu-input-status");
    await expect(status).toBeVisible();
    const box = await status.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
  });
}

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
  await page.goto("/?dev=1&skipMenu=1");
  await expectSimReady(page);
  await expect(page.getByTestId("main-menu")).toBeVisible();
  await expect(page.getByTestId("storage-notice")).toBeHidden();
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("storage-notice")).toContainText("Settings won't be saved");
});
