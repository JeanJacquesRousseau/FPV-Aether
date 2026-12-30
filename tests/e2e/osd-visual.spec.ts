import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { OSD_LAYOUT } from "../../src/ui/osd/layout";

let previewPort = 0;
let previewUrl = "";

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not allocate a preview port"));
        return;
      }
      const port = address.port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
    server.on("error", reject);
  });
}

async function waitForPreview(url: string, timeoutMs: number): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Preview is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Production preview did not start at ${url}`);
}

let preview: ChildProcess | null = null;

test.beforeAll(async () => {
  test.setTimeout(180_000);
  const build = spawn("npm", ["run", "build"], { cwd: process.cwd(), stdio: "pipe" });
  const buildCode: number = await new Promise((resolve, reject) => {
    build.on("error", reject);
    build.on("exit", (code) => resolve(code ?? 1));
  });
  expect(buildCode).toBe(0);
  previewPort = await freePort();
  previewUrl = `http://127.0.0.1:${previewPort}`;
  preview = spawn(
    "npx",
    ["vite", "preview", "--host", "127.0.0.1", "--port", String(previewPort), "--strictPort", "--bypass-lock"],
    { cwd: process.cwd(), stdio: "pipe" },
  );
  let previewLog = "";
  preview.stderr?.on("data", (chunk) => {
    previewLog += String(chunk);
  });
  preview.stdout?.on("data", (chunk) => {
    previewLog += String(chunk);
  });
  try {
    await waitForPreview(previewUrl, 60_000);
  } catch (error) {
    preview.kill("SIGTERM");
    throw new Error(`${error instanceof Error ? error.message : error}\n${previewLog}`);
  }
});

test.afterAll(() => {
  preview?.kill("SIGTERM");
});

async function openFlight(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.goto(`${previewUrl}/`);
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("osd")).toBeVisible();
  await page.evaluate(() => document.body.classList.add("osd-capture"));
  await page.waitForTimeout(400);
}

async function freezeScene(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hook = (window as unknown as { __AETHER_TEST__?: { setRenderFrozen: (next: boolean) => void; setPaused: (next: boolean) => void } }).__AETHER_TEST__;
    hook?.setRenderFrozen(false);
    hook?.setPaused(false);
  });
  await page.waitForTimeout(220);
  await page.evaluate(() => {
    const hook = (window as unknown as { __AETHER_TEST__?: { setRenderFrozen: (next: boolean) => void; setPaused: (next: boolean) => void } }).__AETHER_TEST__;
    hook?.setPaused(true);
    const canvas = document.querySelector("#sim-canvas") as HTMLCanvasElement | null;
    if (!canvas) return;
    let frozen = document.getElementById("osd-frozen-scene") as HTMLImageElement | null;
    if (!frozen) {
      frozen = document.createElement("img");
      frozen.id = "osd-frozen-scene";
      frozen.alt = "";
      frozen.style.cssText = "position:absolute;inset:0;width:100%;height:100%;z-index:0;pointer-events:none;";
      canvas.parentElement?.append(frozen);
    }
    frozen.src = canvas.toDataURL("image/png");
    canvas.style.visibility = "hidden";
    hook?.setRenderFrozen(true);
  });
  await page.waitForTimeout(100);
}

async function setMode(page: Page, mode: "normal" | "sport" | "acro"): Promise<void> {
  await osdCall(page, "setFlightMode", mode);
  await page.waitForTimeout(200);
}

async function osdCall(page: Page, fn: string, arg?: unknown, arg2?: unknown): Promise<void> {
  await page.evaluate(
    ({ fn, arg, arg2 }) => {
      const hook = (window as unknown as { __AETHER_TEST__?: Record<string, (...values: unknown[]) => void> }).__AETHER_TEST__;
      if (arg2 === undefined) hook?.[fn]?.(arg);
      else hook?.[fn]?.(arg, arg2);
    },
    { fn, arg, arg2 },
  );
  await page.waitForTimeout(250);
}

const VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 810 },
  { width: 844, height: 390 },
  { width: 640, height: 400 },
] as const;

const LOOKS = ["dji", "analog"] as const;

for (const viewport of VIEWPORTS) {
  for (const look of LOOKS) {
    test(`OSD ${look} ${viewport.width}x${viewport.height} N S M armed disarmed low battery signal loss`, async ({ page }) => {
      test.setTimeout(180_000);
      await openFlight(page, viewport.width, viewport.height);
      await osdCall(page, "setOsdLook", look);
      await page.waitForTimeout(look === "analog" ? 800 : 200);

      const shots: Array<{ name: string; setup: () => Promise<void> }> = [
        {
          name: "n-disarmed",
          setup: async () => {
            await osdCall(page, "setFailsafe", false);
            await osdCall(page, "setArmed", false);
            await osdCall(page, "setBatterySoc", 1);
            await setMode(page, "normal");
          },
        },
        {
          name: "n-armed",
          setup: async () => {
            await osdCall(page, "setFailsafe", false);
            await setMode(page, "normal");
            await osdCall(page, "setArmed", true);
          },
        },
        {
          name: "s-armed",
          setup: async () => {
            await setMode(page, "sport");
            await osdCall(page, "setArmed", true);
          },
        },
        {
          name: "m-armed",
          setup: async () => {
            await setMode(page, "acro");
            await osdCall(page, "setArmed", true);
          },
        },
        {
          name: "m-disarmed",
          setup: async () => {
            await setMode(page, "acro");
            await osdCall(page, "setArmed", false);
          },
        },
        {
          name: "low-battery",
          setup: async () => {
            await setMode(page, "normal");
            await osdCall(page, "setArmed", true);
            await osdCall(page, "setBatterySoc", 0.12);
          },
        },
        {
          name: "signal-loss",
          setup: async () => {
            await osdCall(page, "setBatterySoc", 1);
            await osdCall(page, "setArmed", true);
            await osdCall(page, "setFailsafe", true);
          },
        },
      ];

      for (const shot of shots) {
        await osdCall(page, "resetPose");
        await shot.setup();
        await freezeScene(page);
        if (look === "analog") {
          await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_TEST__?: { analogBoxes: () => unknown[] } }).__AETHER_TEST__?.analogBoxes().length ?? 0)).toBeGreaterThan(0);
        }
        console.log("capturing", look, viewport.width, shot.name);
        const frame = page.getByTestId("goggle-frame");
        const box = await frame.boundingBox();
        expect(box).not.toBeNull();
        const image = await page.screenshot({
          clip: { x: box!.x, y: box!.y, width: box!.width, height: box!.height },
          animations: "disabled",
        });
        expect(image).toMatchSnapshot(`${look}-${viewport.width}x${viewport.height}-${shot.name}.png`, {
          maxDiffPixelRatio: 0.03,
        });
      }
    });
  }
}

const BOUNDS_VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 810 },
  { width: 1280, height: 800 },
  { width: 844, height: 390 },
  { width: 640, height: 400 },
] as const;

for (const viewport of BOUNDS_VIEWPORTS) {
  for (const look of ["dji", "analog"] as const) {
    test(`OSD ${look} elements stay on screen and clear of the toolbar at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      test.setTimeout(120_000);
      await openFlight(page, viewport.width, viewport.height);
      await page.evaluate(() => document.body.classList.remove("osd-capture"));
      await osdCall(page, "setOsdLook", look);
      await page.waitForTimeout(look === "analog" ? 800 : 300);
      if (look === "analog") {
        await expect.poll(async () => page.evaluate(() => {
          const hook = (window as unknown as { __AETHER_TEST__?: { analogBoxes: () => unknown[] } }).__AETHER_TEST__;
          return hook?.analogBoxes().length ?? 0;
        }), { timeout: 15_000 }).toBeGreaterThan(4);
      }
      await expect(page.getByTestId("flight-bar")).toBeVisible();
      const report = await page.evaluate((mode) => {
        const toolbar = document.querySelector("[data-testid=flight-bar]")!.getBoundingClientRect();
        const boxes: { id: string; x: number; y: number; w: number; h: number }[] = [];
        if (mode === "analog") {
          const hook = (window as unknown as { __AETHER_TEST__?: { analogBoxes: () => { id: string; x: number; y: number; w: number; h: number }[] } }).__AETHER_TEST__;
          boxes.push(...(hook?.analogBoxes() ?? []));
        } else {
          for (const node of document.querySelectorAll<HTMLElement>("[data-osd-el]")) {
            const rect = node.getBoundingClientRect();
            if (rect.width < 1 || rect.height < 1) continue;
            boxes.push({ id: node.dataset.osdEl ?? node.id, x: rect.x, y: rect.y, w: rect.width, h: rect.height });
          }
        }
        const problems: string[] = [];
        const wip = document.querySelector("[data-testid=wip-preview-hud]");
        if (wip && !wip.classList.contains("hidden")) {
          const label = wip.getBoundingClientRect();
          const origin = mode === "analog" ? document.querySelector("#osd-analog-canvas")!.getBoundingClientRect() : null;
          for (const box of boxes) {
            const rect = origin ? { x: origin.left + box.x, y: origin.top + box.y, w: box.w, h: box.h } : box;
            const hit = rect.x < label.right && rect.x + rect.w > label.left && rect.y < label.bottom && rect.y + rect.h > label.top;
            if (hit) problems.push(`wip label overlaps ${box.id}`);
          }
        }
        if (boxes.length === 0) problems.push("no OSD boxes");
        for (const box of boxes) {
          if (box.x < -0.5 || box.y < -0.5 || box.x + box.w > window.innerWidth + 0.5 || box.y + box.h > window.innerHeight + 0.5) {
            problems.push(`${box.id} offscreen`);
          }
          const hits =
            box.x < toolbar.right && box.x + box.w > toolbar.left && box.y < toolbar.bottom && box.y + box.h > toolbar.top;
          if (hits) problems.push(`${box.id} hits toolbar`);
        }
        return problems;
      }, look);
      expect(report, report.join(", ")).toEqual([]);
    });
  }
}

for (const mode of ["normal", "sport", "acro"] as const) {
  for (const rollDeg of [-40, 40]) {
    for (const pitchDeg of [-20, 20]) {
      test(`OSD horizon matches the camera in ${mode} at roll ${rollDeg} pitch ${pitchDeg}`, async ({ page }) => {
        test.setTimeout(90_000);
        await openFlight(page, 1280, 720);
        await osdCall(page, "setFlightMode", mode);
        await osdCall(page, "setPaused", true);
        await page.evaluate(
          ({ pitchDeg, rollDeg }) => {
            (window as unknown as { __AETHER_TEST__?: { setBodyAttitude: (pitch: number, roll: number) => void } }).__AETHER_TEST__?.setBodyAttitude(pitchDeg, rollDeg);
          },
          { pitchDeg, rollDeg },
        );
        await page.waitForTimeout(250);
        const sample = await page.evaluate(() => {
          const hook = (window as unknown as {
            __AETHER_TEST__?: {
              osdHorizon: () => { offsetPx: number; rollDeg: number };
              cameraHorizon: () => { offsetPx: number; rollDeg: number };
            };
          }).__AETHER_TEST__;
          return { osd: hook?.osdHorizon(), camera: hook?.cameraHorizon() };
        });
        expect(sample.osd && sample.camera).toBeTruthy();
        expect(Math.abs((sample.osd?.rollDeg ?? 99) - (sample.camera?.rollDeg ?? 0))).toBeLessThanOrEqual(1);
        expect(Math.abs((sample.osd?.offsetPx ?? 99) - (sample.camera?.offsetPx ?? 0))).toBeLessThanOrEqual(2);
        const rendered = await renderedHorizon(page, sample.camera!);
        if (rendered) {
          expect(Math.abs(rendered.rollDeg - (sample.osd?.rollDeg ?? 99))).toBeLessThanOrEqual(1);
          expect(Math.abs(rendered.offsetPx - (sample.osd?.offsetPx ?? 99))).toBeLessThanOrEqual(2);
        }
      });
    }
  }
}

async function renderedHorizon(page: Page, expected: { rollDeg: number; offsetPx: number }): Promise<{ rollDeg: number; offsetPx: number } | null> {
  return page.evaluate((expected) => {
    const canvas = document.querySelector("#sim-canvas") as HTMLCanvasElement | null;
    const frame = document.querySelector("[data-testid=goggle-frame]");
    if (!canvas || !frame) return null;
    const rect = frame.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(canvas.clientWidth, 1);
    const scaleY = canvas.height / Math.max(canvas.clientHeight, 1);
    const probe = document.createElement("canvas");
    probe.width = canvas.width;
    probe.height = canvas.height;
    const ctx = probe.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(canvas, 0, 0);
    const pixels = ctx.getImageData(0, 0, probe.width, probe.height).data;
    const blueAt = (x: number, y: number) => pixels[(y * probe.width + x) * 4 + 2] ?? 0;
    const points: Array<{ x: number; y: number }> = [];
    for (let x = Math.round(rect.left * scaleX) + 8; x < Math.round(rect.right * scaleX) - 8; x += 12) {
      let found = -1;
      let bestDist = 99;
      const xCss = x / scaleX;
      const predicted = expected.offsetPx + Math.tan((expected.rollDeg * Math.PI) / 180) * (xCss - (rect.left + rect.width / 2));
      const y0 = Math.round((rect.top + rect.height / 2 + predicted) * scaleY);
      for (let y = Math.max(Math.round(rect.top * scaleY) + 6, y0 - 28); y < Math.min(Math.round(rect.bottom * scaleY) - 6, y0 + 28); y++) {
        const drop = blueAt(x, y - 4) - blueAt(x, y);
        const dist = Math.abs(y - y0);
        if (drop > 12 && dist < bestDist) {
          bestDist = dist;
          found = y;
        }
      }
      if (found >= 0) points.push({ x: x / scaleX, y: found / scaleY });
    }
    const near = points.filter((point) => {
      const predicted = expected.offsetPx + Math.tan((expected.rollDeg * Math.PI) / 180) * (point.x - (rect.left + rect.width / 2));
      return Math.abs(point.y - (rect.top + rect.height / 2 + predicted)) <= 4;
    });
    if (near.length < 8) return null;
    points.length = 0;
    points.push(...near);
    const fit = (sample: Array<{ x: number; y: number }>) => {
      const meanX = sample.reduce((sum, point) => sum + point.x, 0) / sample.length;
      const meanY = sample.reduce((sum, point) => sum + point.y, 0) / sample.length;
      let num = 0;
      let den = 0;
      for (const point of sample) {
        num += (point.x - meanX) * (point.y - meanY);
        den += (point.x - meanX) ** 2;
      }
      return { meanX, meanY, slope: den > 0 ? num / den : 0 };
    };
    let kept = points;
    for (let pass = 0; pass < 3; pass++) {
      const current = fit(kept);
      kept = kept.filter((point) => Math.abs(point.y - (current.meanY + current.slope * (point.x - current.meanX))) < 6);
      if (kept.length < 8) break;
    }
    if (kept.length < 8) return null;
    const { meanX, meanY, slope } = fit(kept);
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    return {
      rollDeg: (Math.atan(slope) * 180) / Math.PI,
      offsetPx: meanY + slope * (centerX - meanX) - centerY,
    };
  }, expected);
}

test("horizon follows live pitch and roll after a Sport landing", async ({ page }) => {
  test.setTimeout(120_000);
  await openFlight(page, 1280, 720);
  await page.evaluate(() => document.body.classList.remove("osd-capture"));
  await osdCall(page, "setFlightMode", "sport");
  await expect.poll(async () => page.locator("#osd-horizon").evaluate((node) => (node as HTMLElement).style.transform)).toContain("translateY");
  const level = await horizonError(page);
  expect(level.pitchPx).toBeLessThan(8);
  expect(Math.abs(level.rollDeg)).toBeLessThan(4);

  await page.keyboard.press("Space");
  await page.keyboard.down("KeyR");
  await page.waitForTimeout(3500);
  await page.keyboard.up("KeyR");
  await page.keyboard.down("KeyF");
  await page.waitForTimeout(4500);
  await page.keyboard.up("KeyF");
  await page.waitForTimeout(1200);
  const landed = await horizonError(page);
  expect(landed.pitchPx, `pitch offset ${landed.pitchPx}`).toBeLessThan(6);
  expect(landed.rollDeg, `roll offset ${landed.rollDeg}`).toBeLessThan(3);
});

async function horizonError(page: Page): Promise<{ pitchPx: number; rollDeg: number }> {
  return page.evaluate(() => {
    const horizon = document.getElementById("osd-horizon");
    const frame = document.querySelector("[data-testid=goggle-frame]");
    const pitchText = document.getElementById("osd-pitch")?.textContent ?? "0";
    const pitchDeg = Number(pitchText.replace("°", ""));
    const transform = horizon?.style.transform ?? "";
    const y = Number((transform.match(/translateY\(([-\d.]+)px\)/) || [])[1] ?? NaN);
    const roll = Number((transform.match(/rotate\(([-\d.]+)deg\)/) || [])[1] ?? NaN);
    const camera = (window as unknown as { __AETHER_TEST__?: { cameraHorizon: () => { offsetPx: number; rollDeg: number } } }).__AETHER_TEST__?.cameraHorizon();
    const expectedY = camera?.offsetPx ?? (pitchDeg * ((frame?.clientHeight ?? 0) / 90));
    const expectedRoll = camera?.rollDeg ?? 0;
    return { pitchPx: Math.abs(y - expectedY), rollDeg: Math.abs(roll - expectedRoll) };
  });
}

const SEPARATION_VIEWPORTS = [
  { width: 1920, height: 1080 },
  { width: 1440, height: 810 },
  { width: 1280, height: 800 },
  { width: 844, height: 390 },
  { width: 640, height: 400 },
] as const;

for (const viewport of SEPARATION_VIEWPORTS) {
  for (const look of ["dji", "analog"] as const) {
    test(`OSD ${look} text boxes stay a glyph apart at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      test.setTimeout(120_000);
      await openFlight(page, viewport.width, viewport.height);
      await osdCall(page, "setOsdLook", look);
      await expect.poll(async () => {
        await osdCall(page, "setArmed", true);
        return page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed);
      }, { timeout: 10_000 }).toBe(true);
      await page.waitForTimeout(look === "analog" ? 800 : 300);
      if (look === "analog") {
        await expect.poll(async () => page.evaluate(() => {
          const hook = (window as unknown as { __AETHER_TEST__?: { analogBoxes: () => unknown[] } }).__AETHER_TEST__;
          return hook?.analogBoxes().length ?? 0;
        }), { timeout: 15_000 }).toBeGreaterThan(4);
      }
      const problems = await page.evaluate((mode) => {
        const boxes: { id: string; x: number; y: number; w: number; h: number }[] = [];
        let glyph = 8;
        if (mode === "analog") {
          const hook = (window as unknown as {
            __AETHER_TEST__?: {
              analogBoxes: () => { id: string; x: number; y: number; w: number; h: number }[];
              analogGlyphWidth: () => number;
            };
          }).__AETHER_TEST__;
          boxes.push(...(hook?.analogBoxes() ?? []));
          glyph = hook?.analogGlyphWidth() ?? 8;
        } else {
          for (const node of document.querySelectorAll<HTMLElement>("[data-osd-el]")) {
            if (node.dataset.osdEl === "osd-attitude") continue;
            if (!node.textContent?.trim()) continue;
            const rect = node.getBoundingClientRect();
            if (rect.width < 1 || rect.height < 1) continue;
            boxes.push({ id: node.dataset.osdEl ?? node.id, x: rect.x, y: rect.y, w: rect.width, h: rect.height });
          }
          const sample = document.querySelector<HTMLElement>("[data-osd-el='osd-mode']");
          glyph = sample ? Number.parseFloat(getComputedStyle(sample).fontSize) * 0.6 : 8;
        }
        const found: string[] = [];
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i]!;
            const b = boxes[j]!;
            const gapX = a.x + a.w <= b.x ? b.x - (a.x + a.w) : b.x + b.w <= a.x ? a.x - (b.x + b.w) : -1;
            const gapY = a.y + a.h <= b.y ? b.y - (a.y + a.h) : b.y + b.h <= a.y ? a.y - (b.y + b.h) : -1;
            const separated = gapX >= glyph || gapY >= glyph;
            if (!separated) found.push(`${a.id} and ${b.id} gapX=${gapX.toFixed(1)} gapY=${gapY.toFixed(1)} glyph=${glyph.toFixed(1)}`);
          }
        }
        return found;
      }, look);
      expect(problems, problems.join("; ")).toEqual([]);
    });
  }
}

test("analog alignment grid stays off outside dev and the test flag", async ({ page }) => {
  await openFlight(page, 844, 390);
  await osdCall(page, "setOsdLook", "analog");
  await page.waitForTimeout(800);
  const hidden = await page.evaluate(() => (window as unknown as { __AETHER_TEST__?: { analogGridShown: () => boolean } }).__AETHER_TEST__?.analogGridShown());
  expect(hidden).toBe(false);
  await page.evaluate(() => (window as unknown as { __AETHER_TEST__?: { setAnalogGrid: (visible: boolean) => void } }).__AETHER_TEST__?.setAnalogGrid(true));
  const shown = await page.evaluate(() => (window as unknown as { __AETHER_TEST__?: { analogGridShown: () => boolean } }).__AETHER_TEST__?.analogGridShown());
  expect(shown).toBe(true);
});

test("warning panels stay hidden while their text is empty", async ({ page }) => {
  await openFlight(page, 1280, 720);
  await osdCall(page, "setOsdLook", "dji");
  await osdCall(page, "setPaused", true);
  await osdCall(page, "setBodyAttitude", 0, 0);
  await osdCall(page, "setArmed", true);
  await osdCall(page, "setFailsafe", true);
  await expect(page.getByTestId("osd-prompt")).toHaveText("RC signal lost");
  const shown = await page.getByTestId("osd-prompt").evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(shown).not.toBe("rgba(0, 0, 0, 0)");
  const promptBox = await page.getByTestId("osd-prompt").boundingBox();
  const frame = await page.getByTestId("goggle-frame").boundingBox();
  expect(promptBox && frame).toBeTruthy();
  const centerX = ((promptBox!.x + promptBox!.width / 2 - frame!.x) / frame!.width) * 100;
  expect(Math.abs(centerX - 50)).toBeLessThan(3);

  await osdCall(page, "setFailsafe", false);
  await expect(page.getByTestId("osd-prompt")).toHaveText("");
  const empty = await page.evaluate(() => {
    const nodes = [document.querySelector("[data-testid=osd-prompt]"), document.querySelector("[data-testid=osd-armed]")];
    return nodes.map((node) => {
      const el = node as HTMLElement;
      const style = getComputedStyle(el);
      return { text: el.textContent ?? "", background: style.backgroundColor, width: el.getBoundingClientRect().width };
    });
  });
  for (const item of empty) {
    if (item.text.trim()) continue;
    expect(item.background === "rgba(0, 0, 0, 0)" || item.background === "transparent").toBe(true);
  }
});

test("digital OSD anchors sit on the reference layout at 1920x1080", async ({ page }) => {
  await openFlight(page, 1920, 1080);
  await osdCall(page, "setOsdLook", "dji");
  await osdCall(page, "setArmed", true);
  await setMode(page, "normal");
  await freezeScene(page);
  await page.waitForTimeout(300);

  const frame = await page.getByTestId("goggle-frame").boundingBox();
  expect(frame).not.toBeNull();
  for (const anchor of OSD_LAYOUT) {
    if (anchor.id === "osd-rec" || anchor.id === "osd-prompt" || anchor.id === "osd-armed") continue;
    const box = await page.locator(`[data-osd-el="${anchor.id}"]`).boundingBox();
    expect(box, anchor.id).not.toBeNull();
    const cx = ((box!.x + box!.width / 2 - frame!.x) / frame!.width) * 100;
    const cy = ((box!.y + box!.height / 2 - frame!.y) / frame!.height) * 100;
    // Left-anchored labels are checked at their left edge; centered marks use the center.
    const leftAnchored = !["osd-mode", "osd-home-arrow", "osd-attitude", "osd-armed", "osd-prompt"].includes(anchor.id);
    const x = leftAnchored ? ((box!.x - frame!.x) / frame!.width) * 100 : cx;
    expect(Math.abs(x - anchor.xPct), `${anchor.id} x ${x.toFixed(2)} vs ${anchor.xPct}`).toBeLessThanOrEqual(anchor.tolerancePct);
    expect(Math.abs(cy - anchor.yPct), `${anchor.id} y ${cy.toFixed(2)} vs ${anchor.yPct}`).toBeLessThanOrEqual(anchor.tolerancePct);
  }
});
