import { expect, test, type Page } from "@playwright/test";

const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 810 },
  { width: 1280, height: 800 },
  { width: 844, height: 390 },
  { width: 640, height: 400 },
] as const;

async function overlaps(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const hits = (a: DOMRect, b: DOMRect) =>
      a.width > 0 && b.width > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const problems: string[] = [];
    const blockers = ["[data-testid=attribution]", "[data-testid=wip-preview-hud]"]
      .map((selector) => document.querySelector(selector))
      .filter((node): node is Element => {
        if (!node) return false;
        const style = getComputedStyle(node);
        return !node.classList.contains("hidden") && style.display !== "none" && style.visibility !== "hidden";
      });
    const boxes: { id: string; rect: DOMRect }[] = [];
    const analog = document.querySelector(".osd")?.classList.contains("osd-analog");
    if (analog) {
      const hook = (window as unknown as { __AETHER_TEST__?: { analogBoxes: () => { id: string; x: number; y: number; w: number; h: number }[] } }).__AETHER_TEST__;
      for (const box of hook?.analogBoxes() ?? []) boxes.push({ id: box.id, rect: new DOMRect(box.x, box.y, box.w, box.h) });
    } else {
      for (const node of document.querySelectorAll<HTMLElement>("[data-osd-el]")) {
        const rect = node.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) boxes.push({ id: node.dataset.osdEl ?? node.id, rect });
      }
    }
    for (const blocker of blockers) {
      const rect = blocker.getBoundingClientRect();
      for (const box of boxes) {
        if (hits(rect, box.rect)) problems.push(`${blocker.getAttribute("data-testid")} overlaps ${box.id}`);
      }
    }
    return problems;
  });
}

for (const viewport of VIEWPORTS) {
  for (const look of ["dji", "analog"] as const) {
    for (const expanded of [false, true]) {
      for (const controller of [false, true]) {
        test(`clearance ${viewport.width}x${viewport.height} ${look} expanded=${expanded} controller=${controller}`, async ({ page }) => {
          if (controller) {
            await page.addInitScript(() => {
              const pad = {
                id: "Sony DualShock 4",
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
          await page.setViewportSize(viewport);
          await page.goto("/?dev=1");
          await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
          await page.getByTestId("location-selector").selectOption("mtl-olympic-stadium");
          await expect(page.getByTestId("location-selector")).toHaveValue("mtl-olympic-stadium");
          await page.waitForTimeout(1500);
          await expect.poll(async () => {
            if (await page.getByTestId("osd").isVisible()) return true;
            await page.getByTestId("fly-button").click();
            return page.getByTestId("osd").isVisible();
          }, { timeout: 15_000 }).toBe(true);
          await expect(page.getByTestId("attribution-toggle")).toBeVisible();
          await page.evaluate((next) => {
            (window as unknown as { __AETHER_TEST__?: { setOsdLook: (look: string) => void } }).__AETHER_TEST__?.setOsdLook(next);
          }, look);
          if (look === "analog") await expect.poll(async () => page.evaluate(() => document.body.dataset.osdReady)).toBe("true");
          if (expanded) await page.getByTestId("attribution-toggle").hover();
          const small = viewport.width <= 844 || viewport.height <= 420;
          if (small && expanded) {
            await expect(page.getByTestId("attribution-toggle")).toBeVisible();
            await expect(page.locator(".attribution-detail")).toBeHidden();
          }
          const problems = await overlaps(page);
          expect(problems, problems.join(", ")).toEqual([]);
        });
      }
    }
  }
}
