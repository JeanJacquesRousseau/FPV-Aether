import { expect, test, type Page } from "@playwright/test";
import { expectLocationReady, expectSimReady, SIM_READY_TIMEOUT_MS } from "./simReady";

const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 810 },
  { width: 1280, height: 800 },
  { width: 844, height: 390 },
  { width: 640, height: 400 },
  { width: 390, height: 844 },
] as const;

async function mockController(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const pad = {
      id: "Sony DualShock 4 (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
      index: 0,
      connected: true,
      mapping: "standard",
      timestamp: 1,
      axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    navigator.getGamepads = () => [pad as unknown as Gamepad];
  });
}

async function blockStorage(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const blocked = () => {
      throw new DOMException("blocked", "SecurityError");
    };
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get: blocked,
    });
  });
}

async function attributionOverlaps(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const attribution = document.querySelector("[data-testid=attribution]")!.getBoundingClientRect();
    const hits = (a: DOMRect, b: DOMRect) =>
      a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const names: string[] = [];
    const osd = document.querySelector("[data-testid=osd]");
    if (osd) {
      for (const child of osd.querySelectorAll("*")) {
        if ((child as HTMLElement).id === "osd-analog-canvas") continue;
        const rect = child.getBoundingClientRect();
        if (hits(attribution, rect)) names.push(child.id || child.className || child.tagName);
      }
    }
    const boxes = (window as unknown as { __AETHER_TEST__?: { analogBoxes?: () => { id: string; x: number; y: number; w: number; h: number }[] } }).__AETHER_TEST__?.analogBoxes?.() ?? [];
    for (const box of boxes) {
      const rect = new DOMRect(box.x, box.y, box.w, box.h);
      if (hits(attribution, rect)) names.push(box.id);
    }
    const label = document.querySelector("[data-testid=wip-preview-hud]");
    if (label && !label.classList.contains("hidden") && getComputedStyle(label).display !== "none") {
      const labelRect = label.getBoundingClientRect();
      for (const box of boxes) {
        const rect = new DOMRect(box.x, box.y, box.w, box.h);
        if (hits(labelRect, rect)) names.push(`label:${box.id}`);
      }
    }
    for (const selector of [
      "[data-testid=input-hint]",
      "[data-testid=storage-notice]",
      "[data-testid=map-banner]",
      "[data-testid=status-line]",
      "[data-testid=menu-input-status]",
    ]) {
      const node = document.querySelector(selector);
      if (!node || node.classList.contains("hidden")) continue;
      if (hits(attribution, node.getBoundingClientRect())) names.push(selector);
    }
    return names;
  });
}

for (const viewport of VIEWPORTS) {
  for (const controller of [false, true]) {
    for (const storageBlocked of [false, true]) {
      test(`attribution clears OSD and banners at ${viewport.width}x${viewport.height} controller=${controller} storageBlocked=${storageBlocked}`, async ({
        page,
      }) => {
        if (controller) await mockController(page);
        if (storageBlocked) await blockStorage(page);
        await page.setViewportSize(viewport);
        test.setTimeout(60_000);
        await page.goto("/?dev=1&skipMenu=1");
        await expectSimReady(page);
        await page.getByTestId("location-selector").selectOption("mtl-olympic-stadium");
        await expect(page.getByTestId("location-selector")).toHaveValue("mtl-olympic-stadium");
        await expectLocationReady(page, "mtl-olympic-stadium");
        if (!controller) {
          await expect(page.getByTestId("menu-input-status")).toBeVisible();
          const menuOverlaps = await attributionOverlaps(page);
          expect(menuOverlaps, menuOverlaps.join(", ")).toEqual([]);
        }
        await page.getByTestId("fly-button").click();
        await expect(page.getByTestId("osd")).toBeVisible();
        await expect(page.getByTestId("attribution")).toBeVisible();
        if (controller) {
          await expect(page.getByTestId("input-hint")).toBeHidden();
        } else {
          await expect(page.getByTestId("input-hint")).toBeVisible();
        }
        if (storageBlocked) {
          await expect(page.getByTestId("storage-notice")).toBeVisible();
        }
        const overlaps = await attributionOverlaps(page);
        expect(overlaps, overlaps.join(", ")).toEqual([]);
        await page.getByTestId("attribution-toggle").hover();
        const hoverOverlaps = await attributionOverlaps(page);
        expect(hoverOverlaps, hoverOverlaps.join(", ")).toEqual([]);
        await page.evaluate(() => {
          (window as unknown as { __AETHER_TEST__?: { setOsdLook: (look: "analog") => void } }).__AETHER_TEST__?.setOsdLook("analog");
        });
        await expect
          .poll(async () => page.evaluate(() => document.body.dataset.osdReady), { timeout: SIM_READY_TIMEOUT_MS })
          .toBe("true");
        await page.getByTestId("attribution-toggle").hover();
        const analogOverlaps = await attributionOverlaps(page);
        expect(analogOverlaps, analogOverlaps.join(", ")).toEqual([]);
        const box = await page.getByTestId("attribution").boundingBox();
        expect(box).toBeTruthy();
        expect(box!.y).toBeLessThan(viewport.height * 0.45);
        expect(box!.x + box!.width).toBeGreaterThan(viewport.width * 0.55);
      });
    }
  }
}
