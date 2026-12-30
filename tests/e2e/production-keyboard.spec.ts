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
    await page.goto(`${previewUrl}/`);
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
    await page.goto(`${previewUrl}/`);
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
    await page.goto(`${previewUrl}/`);
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("osd")).toBeVisible();

    const setPad = async (throttleAxis: number, arm: boolean) => {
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
    };

    await setPad(1, false);
    await page.waitForTimeout(100);
    await setPad(1, true);
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(true);
    await setPad(1, false);
    await expect.poll(async () => page.getByTestId("osd-rec").innerText()).toBe("REC");
    const startZ = await nedDownM(page);
    await setPad(0, false);
    await page.waitForTimeout(200);
    await setPad(-1, false);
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
    await page.goto(`${previewUrl}/`);
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    await page.getByTestId("fly-button").click();
    await expect(page.getByTestId("osd")).toBeVisible();
    await page.evaluate(() => {
      const start = performance.now();
      while (performance.now() - start < 1500) {
        // Block the main thread the way a slow headless ReadPixels frame does.
      }
    });

    const setPad = async (throttleAxis: number, arm: boolean) => {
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
    };

    await setPad(1, false);
    await page.waitForTimeout(100);
    await setPad(1, true);
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(true);
    await setPad(1, false);
    await expect.poll(async () => page.getByTestId("osd-rec").innerText()).toBe("REC");
    const startZ = await nedDownM(page);
    await setPad(-1, false);
    await expect.poll(async () => climbM(page, startZ), { timeout: 15000 }).toBeGreaterThan(1.5);
    await expect(page.getByTestId("osd-prompt")).not.toHaveText(/signal lost/i);
  });
});
