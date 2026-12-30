import { spawn, type ChildProcess } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

const previewPort = 4181;
const previewUrl = `http://127.0.0.1:${previewPort}`;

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

async function climbM(page: Page, startZ: number): Promise<number> {
  const z = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number } } }).__AETHER_DEBUG__?.position?.z);
  return typeof z === "number" ? startZ - z : Number.NaN;
}

async function nedDownM(page: Page): Promise<number> {
  const z = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number } } }).__AETHER_DEBUG__?.position?.z);
  return typeof z === "number" ? z : Number.NaN;
}

async function setMockPad(page: Page, throttleAxis: number, arm: boolean): Promise<void> {
  await page.evaluate(
    ([axis, pressed]) => {
      const pad = (window as unknown as { __mockPad: { axes: number[]; buttons: { pressed: boolean; value: number }[]; timestamp: number } }).__mockPad;
      pad.axes[1] = axis;
      pad.buttons[0]!.pressed = pressed;
      pad.buttons[0]!.value = pressed ? 1 : 0;
      pad.timestamp += 1;
    },
    [throttleAxis, arm] as const,
  );
}

async function armMockPad(page: Page): Promise<void> {
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { flying?: boolean } }).__AETHER_DEBUG__?.flying)).toBe(true);
  await setMockPad(page, 1, false);
  await expect.poll(async () => page.getByTestId("osd-armed").innerText()).toBe("Motors locked");
  await setMockPad(page, 1, true);
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed), { timeout: 8000 }).toBe(true);
  await setMockPad(page, 1, false);
  await expect.poll(async () => page.getByTestId("osd-rec").innerText()).toBe("REC");
}

test.describe("production keyboard and pad takeoff", () => {
  test.describe.configure({ mode: "serial" });
  let preview: ChildProcess | null = null;

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    const build = spawn("npm", ["run", "build"], { cwd: process.cwd(), stdio: "pipe" });
    const buildCode: number = await new Promise((resolve, reject) => {
      build.on("error", reject);
      build.on("exit", (code) => resolve(code ?? 1));
    });
    expect(buildCode).toBe(0);
    preview = spawn(
      "npx",
      ["vite", "preview", "--host", "127.0.0.1", "--port", String(previewPort), "--strictPort", "--bypass-lock"],
      { cwd: process.cwd(), stdio: "pipe" },
    );
    await waitForPreview(previewUrl, 30_000);
  });

  test.afterAll(() => {
    preview?.kill("SIGTERM");
  });

  test("keyboard Space arms and R climbs with no gamepad", async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(`${previewUrl}/?skipMenu=1`);
    await expect(page.getByTestId("wip-preview-menu")).toContainText("WIP preview");
    await expect(page.getByTestId("wip-preview-menu")).not.toContainText("dev");
    await expect(page.getByTestId("weather-toggle")).toBeHidden();
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    const favicon = await page.request.get(`${previewUrl}/favicon.ico`);
    expect(favicon.ok()).toBe(true);

    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("osd")).toBeVisible();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("osd-rec")).toHaveText("REC");
    const startZ = await nedDownM(page);
    await page.keyboard.down("KeyR");
    await expect.poll(async () => climbM(page, startZ), { timeout: 15000 }).toBeGreaterThan(1.5);
    await page.keyboard.up("KeyR");
    await expect(page.getByTestId("osd-prompt")).not.toHaveText(/signal lost/i);
    const debug = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { failsafe?: boolean } }).__AETHER_DEBUG__);
    expect(debug?.failsafe).toBe(false);
  });

  test("keyboard still arms and climbs after a 1.5 s main-thread stall", async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto(`${previewUrl}/?skipMenu=1`);
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("osd")).toBeVisible();
    await page.evaluate(() => {
      const start = performance.now();
      while (performance.now() - start < 1500) {
        // Block the main thread the way a slow headless ReadPixels frame does.
      }
    });
    await page.keyboard.press("Space");
    await expect(page.getByTestId("osd-rec")).toHaveText("REC");
    const startZ = await nedDownM(page);
    await page.keyboard.down("KeyR");
    await expect.poll(async () => climbM(page, startZ), { timeout: 15000 }).toBeGreaterThan(1.5);
    await page.keyboard.up("KeyR");
    await expect(page.getByTestId("osd-prompt")).not.toHaveText(/signal lost/i);
    const debug = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { failsafe?: boolean } }).__AETHER_DEBUG__);
    expect(debug?.failsafe).toBe(false);
  });

  test("mocked pad arms with the stick down, then climbs from centre", async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => {
      const buttons = Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 }));
      const pad = {
        id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
        index: 0,
        connected: true,
        mapping: "standard",
        timestamp: 1,
        axes: [0, 1, 0, 0],
        buttons,
      };
      (window as unknown as { __mockPad: typeof pad }).__mockPad = pad;
      navigator.getGamepads = () => [pad as unknown as Gamepad];
    });
    await page.goto(`${previewUrl}/?skipMenu=1`);
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("osd")).toBeVisible();

    await armMockPad(page);
    const startZ = await nedDownM(page);
    await setMockPad(page, 0, false);
    await page.waitForTimeout(200);
    await setMockPad(page, -1, false);
    await expect.poll(async () => climbM(page, startZ), { timeout: 15000 }).toBeGreaterThan(1.5);
    await expect(page.getByTestId("osd-prompt")).not.toHaveText(/signal lost/i);
  });

  test("mocked pad still arms and climbs after a 1.5 s main-thread stall", async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => {
      const buttons = Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 }));
      const pad = {
        id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
        index: 0,
        connected: true,
        mapping: "standard",
        timestamp: 1,
        axes: [0, 1, 0, 0],
        buttons,
      };
      (window as unknown as { __mockPad: typeof pad }).__mockPad = pad;
      navigator.getGamepads = () => [pad as unknown as Gamepad];
    });
    await page.goto(`${previewUrl}/?skipMenu=1`);
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("osd")).toBeVisible();
    await page.evaluate(() => {
      const start = performance.now();
      while (performance.now() - start < 1500) {
        // Block the main thread the way a slow headless ReadPixels frame does.
      }
    });

    await armMockPad(page);
    const startZ = await nedDownM(page);
    await setMockPad(page, -1, false);
    await expect.poll(async () => climbM(page, startZ), { timeout: 15000 }).toBeGreaterThan(1.5);
    await expect(page.getByTestId("osd-prompt")).not.toHaveText(/signal lost/i);
  });

  test("mocked DS4 re-arms in Manual after a crash hold", async ({ page }) => {
    test.setTimeout(120_000);
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript(() => {
      const buttons = Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 }));
      const pad = {
        id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
        index: 0,
        connected: true,
        mapping: "standard",
        timestamp: 1,
        axes: [0, 1, 0, 0],
        buttons,
      };
      (window as unknown as { __mockPad: typeof pad }).__mockPad = pad;
      navigator.getGamepads = () => [pad as unknown as Gamepad];
    });
    await page.goto(`${previewUrl}/?skipMenu=1`);
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    await page.getByTestId("flight-mode-selector").selectOption("acro");
    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("osd")).toBeVisible();
    await armMockPad(page);
    const startZ = await nedDownM(page);
    await setMockPad(page, -1, false);
    await expect.poll(async () => climbM(page, startZ), { timeout: 15000 }).toBeGreaterThan(3);

    await page.evaluate(() => {
      const pad = (window as unknown as { __mockPad: { axes: number[]; timestamp: number } }).__mockPad;
      pad.axes = [1, 1, 1, 0];
      pad.timestamp += 1;
    });
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { crashHint?: string | null } }).__AETHER_DEBUG__?.crashHint ?? ""), { timeout: 15_000 }).toMatch(/^CRASH/);
    await expect(page.getByTestId("osd-prompt")).toHaveText(/Aircraft crashed|Aircraft tipped over/);
    const crashedAt = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { simTimeS?: number } }).__AETHER_DEBUG__?.simTimeS ?? 0);
    await page.waitForTimeout(3000);
    const afterHold = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { simTimeS?: number; envTimeS?: number } }).__AETHER_DEBUG__);
    // Headless frames can drop catch-up time, but the crash hold must keep running.
    expect(afterHold?.simTimeS ?? 0).toBeGreaterThan(crashedAt + 0.5);
    expect(Math.abs((afterHold?.envTimeS ?? -1) - (afterHold?.simTimeS ?? 0))).toBeLessThanOrEqual(0.002);
    expect(pageErrors).toEqual([]);

    await expect.poll(async () => {
      const armedText = await page.getByTestId("osd-armed").innerText();
      const prompt = await page.getByTestId("osd-prompt").innerText();
      if (/Aircraft not level/.test(`${armedText} ${prompt}`)) return `${armedText} ${prompt}`;
      await setMockPad(page, 1, false);
      await page.waitForTimeout(120);
      await setMockPad(page, 1, true);
      return `${await page.getByTestId("osd-armed").innerText()} ${await page.getByTestId("osd-prompt").innerText()}`;
    }, { timeout: 8000 }).toMatch(/Aircraft not level/);
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(false);
    await page.evaluate(() => {
      const pad = (window as unknown as { __mockPad: { buttons: { pressed: boolean; value: number }[]; timestamp: number } }).__mockPad;
      pad.buttons[0]!.pressed = false;
      pad.buttons[0]!.value = 0;
      pad.timestamp += 1;
    });
    expect(pageErrors).toEqual([]);
    // The wreck is still inverted, so reset to the pad and confirm lift-off still works.
    await page.evaluate(() => {
      const pad = (window as unknown as { __mockPad: { axes: number[]; timestamp: number } }).__mockPad;
      pad.axes = [0, 1, 0, 0];
      pad.timestamp += 1;
    });
    await page.keyboard.press("Backspace");
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { crashHint?: string | null } }).__AETHER_DEBUG__?.crashHint ?? ""), { timeout: 8000 }).not.toMatch(/^CRASH/);
    await expect.poll(async () => page.getByTestId("osd-armed").innerText(), { timeout: 8000 }).toBe("Motors locked");
    await setMockPad(page, 1, false);
    await page.waitForTimeout(250);
    await setMockPad(page, 1, true);
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed), { timeout: 8000 }).toBe(true);
    await setMockPad(page, 1, false);
    let resetZ = await nedDownM(page);
    await setMockPad(page, -1, false);
    try {
      await expect.poll(async () => climbM(page, resetZ), { timeout: 8000 }).toBeGreaterThan(1);
    } catch {
      await page.keyboard.press("Backspace");
      await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { crashHint?: string | null } }).__AETHER_DEBUG__?.crashHint ?? "")).not.toMatch(/^CRASH/);
      await setMockPad(page, 1, false);
      await page.waitForTimeout(250);
      await setMockPad(page, 1, true);
      await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed), { timeout: 8000 }).toBe(true);
      await setMockPad(page, 1, false);
      resetZ = await nedDownM(page);
      await setMockPad(page, -1, false);
      await expect.poll(async () => climbM(page, resetZ), { timeout: 15000 }).toBeGreaterThan(1);
    }
    expect(pageErrors).toEqual([]);
    await expect(page.getByTestId("osd-prompt")).not.toHaveText(/crash|tip/i);
  });

  test("disarmed aircraft does not slide on the spawn pad", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto(`${previewUrl}/?skipMenu=1`);
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("osd")).toBeVisible();
    const start = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { x: number; y: number } } }).__AETHER_DEBUG__?.position);
    await page.waitForTimeout(2500);
    const end = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { x: number; y: number }; armed?: boolean } }).__AETHER_DEBUG__);
    expect(end?.armed).toBe(false);
    const dx = (end?.position?.x ?? 99) - (start?.x ?? 0);
    const dy = (end?.position?.y ?? 99) - (start?.y ?? 0);
    expect(Math.hypot(dx, dy)).toBeLessThan(0.25);
  });

  test("a Manual flip into the promenade crashes and disarms", async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => {
      const buttons = Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 }));
      const pad = {
        id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)",
        index: 0,
        connected: true,
        mapping: "standard",
        timestamp: 1,
        axes: [0, 1, 0, 0],
        buttons,
      };
      (window as unknown as { __mockPad: typeof pad }).__mockPad = pad;
      navigator.getGamepads = () => [pad as unknown as Gamepad];
    });
    await page.goto(`${previewUrl}/?skipMenu=1`);
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    await page.getByTestId("flight-mode-selector").selectOption("acro");
    await page.getByTestId("fly-button").click();
    await armMockPad(page);
    const startZ = await nedDownM(page);
    await setMockPad(page, -1, false);
    await expect.poll(async () => climbM(page, startZ), { timeout: 15000 }).toBeGreaterThan(3);
    await page.evaluate(() => {
      const pad = (window as unknown as { __mockPad: { axes: number[]; timestamp: number } }).__mockPad;
      pad.axes = [1, 1, 1, 0];
      pad.timestamp += 1;
    });
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { crashHint?: string | null } }).__AETHER_DEBUG__?.crashHint ?? ""), { timeout: 15_000 }).toMatch(/^CRASH/);
    await expect(page.getByTestId("osd-prompt")).toHaveText(/Aircraft crashed|Aircraft tipped over/);
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(false);
    const panel = await page.getByTestId("osd-prompt").evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(panel).not.toBe("rgba(0, 0, 0, 0)");
  });
});
