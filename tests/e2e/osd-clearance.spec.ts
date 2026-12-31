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

for (const controller of [false, true]) {
test(`attribution and preview label stay clear of the OSD, controller=${controller}`, async ({ page }) => {
  test.setTimeout(180_000);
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
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 180_000 }).toBe("true");
  await page.getByTestId("location-selector").selectOption("mtl-olympic-stadium");
  await expect(page.getByTestId("location-selector")).toHaveValue("mtl-olympic-stadium");
  await page.waitForTimeout(1500);
  await expect.poll(async () => {
    if ((await page.getByTestId("osd").isVisible()) && (await page.getByTestId("attribution-toggle").isVisible())) return true;
    if (await page.getByTestId("location-selector").isVisible()) {
      await page.getByTestId("location-selector").selectOption("mtl-olympic-stadium");
    }
    if (await page.getByTestId("fly-button").isVisible()) await page.getByTestId("fly-button").click();
    return (await page.getByTestId("osd").isVisible()) && (await page.getByTestId("attribution-toggle").isVisible());
  }, { timeout: 30_000 }).toBe(true);

  const problems: string[] = [];
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    for (const look of ["dji", "analog"] as const) {
      const ready = async () => {
        if (!(await page.getByTestId("osd").isVisible())) {
          if (await page.getByTestId("fly-button").isVisible()) await page.getByTestId("fly-button").click();
          await expect(page.getByTestId("osd")).toBeVisible();
        }
        await page.evaluate((next) => {
          (window as unknown as { __AETHER_TEST__?: { setOsdLook: (look: string) => void } }).__AETHER_TEST__?.setOsdLook(next);
        }, look);
        if (look === "analog") {
          await expect.poll(async () => page.evaluate(() => document.body.dataset.osdReady), { timeout: 15_000 }).toBe("true");
        }
      };
      try {
        await ready();
      } catch {
        await page.goto("/?dev=1&skipMenu=1");
        await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 180_000 }).toBe("true");
        await page.getByTestId("location-selector").selectOption("mtl-olympic-stadium");
        await page.waitForTimeout(1500);
        await page.setViewportSize(viewport);
        await ready();
      }
      for (const expanded of [false, true]) {
        const measure = async () => {
          await page.evaluate((open) => {
            document.querySelector("[data-testid=attribution]")?.classList.toggle("open", open);
          }, expanded);
          const small = viewport.width <= 844 || viewport.height <= 420;
          if (small) {
            await expect(page.locator(".attribution-detail")).toBeHidden();
            await expect(page.getByTestId("wip-preview-hud")).toBeHidden();
          }
          return overlaps(page);
        };
        let found: string[] = [];
        try {
          found = await measure();
        } catch {
          await page.goto("/?dev=1&skipMenu=1");
          await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 180_000 }).toBe("true");
          await page.getByTestId("location-selector").selectOption("mtl-olympic-stadium");
          await page.waitForTimeout(1500);
          await page.setViewportSize(viewport);
          await ready();
          found = await measure();
        }
        for (const item of found) problems.push(`${viewport.width}x${viewport.height} ${look} expanded=${expanded}: ${item}`);
        if (viewport.width === 640 && viewport.height === 400 && look === "analog" && !expanded) {
          const analogCase = await page.evaluate(() => {
            const hook = (window as unknown as { __AETHER_TEST__?: { analogGlyphWidth: () => number; analogBoxes: () => { id: string; x: number; y: number; w: number; h: number }[] } }).__AETHER_TEST__;
            const boxes = hook?.analogBoxes() ?? [];
            const prompt = boxes.find((box) => box.id === "analog-prompt");
            const speed = boxes.find((box) => box.id === "analog-speed");
            const overlap = Boolean(prompt && speed && prompt.x < speed.x + speed.w && prompt.x + prompt.w > speed.x && prompt.y < speed.y + speed.h && prompt.y + prompt.h > speed.y);
            return {
              glyph: hook?.analogGlyphWidth() ?? 0,
              toolbar: Boolean(document.getElementById("flight-bar") && !document.getElementById("flight-bar")!.classList.contains("hidden")),
              prompt: document.querySelector(".osd-analog") ? (prompt ? "MOTORS" : "") : "",
              overlap,
            };
          });
          if (analogCase.glyph < 24) problems.push(`640x400 analog glyph ${analogCase.glyph} is below 2x`);
          if (!analogCase.toolbar) problems.push("640x400 analog toolbar hidden");
          if (analogCase.overlap) problems.push("640x400 MOTORS LOCKED overlaps speed");
        }
      }
    }
  }
  expect(problems, problems.join(", ")).toEqual([]);
});
}
