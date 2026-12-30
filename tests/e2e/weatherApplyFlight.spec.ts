import { expect, test, type Page } from "@playwright/test";

async function mockPad(page: Page): Promise<void> {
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
}

const press = (page: Page, index: number, down: boolean) =>
  page.evaluate(
    ([index, down]) => {
      const pad = (window as unknown as { __mockPad: { buttons: { pressed: boolean; value: number }[]; timestamp: number } }).__mockPad;
      pad.buttons[index]!.pressed = down;
      pad.buttons[index]!.value = down ? 1 : 0;
      pad.timestamp++;
    },
    [index, down] as const,
  );

const tap = async (page: Page, index: number) => {
  await press(page, index, true);
  await page.waitForTimeout(120);
  await press(page, index, false);
  await page.waitForTimeout(120);
};

const axes = (page: Page, values: number[]) =>
  page.evaluate((values) => {
    const pad = (window as unknown as { __mockPad: { axes: number[]; timestamp: number } }).__mockPad;
    pad.axes = values;
    pad.timestamp++;
  }, values);

type Debug = {
  timeS: number;
  paused: boolean;
  armed: boolean;
  presetId: string;
  weatherPresetId: string;
  windNed: { x: number; y: number; z: number };
  particleCount: number;
  position: { x: number; y: number; z: number } | null;
};

const debug = (page: Page) =>
  page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: Debug }).__AETHER_DEBUG__);

test("F5-11: DS4 Apply keeps an armed flight and blends Rain over 3 s", async ({ page }) => {
  await mockPad(page);
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("flight-bar")).toBeVisible();
  await page.waitForTimeout(400);
  await axes(page, [0, 1, 0, 0]);
  await tap(page, 0);
  await expect.poll(async () => (await debug(page))?.armed).toBe(true);
  await page.waitForTimeout(600);

  const before = await debug(page);
  expect(before?.armed).toBe(true);
  expect(before?.timeS).toBeGreaterThan(0.2);
  const timeBefore = before!.timeS;
  const positionBefore = before!.position!;

  await press(page, 9, true);
  await expect(page.getByTestId("weather-panel")).toBeVisible();
  await press(page, 9, false);
  await page.waitForTimeout(150);

  await tap(page, 13);
  await tap(page, 15);
  await expect(page.locator("[data-preset=rain]")).toHaveAttribute("data-focused", "true");
  await tap(page, 0);
  await expect(page.getByTestId("weather-summary")).toContainText("Rain");
  await tap(page, 15);
  await tap(page, 15);
  await expect(page.getByTestId("weather-apply")).toHaveClass(/focused/);
  await tap(page, 0);
  await expect(page.getByTestId("weather-panel")).toBeHidden();

  const justApplied = await debug(page);
  expect(justApplied?.armed).toBe(true);
  expect(justApplied?.paused).toBe(false);
  expect(justApplied?.weatherPresetId).toBe("rain");
  expect(justApplied?.timeS).toBeGreaterThan(timeBefore);
  expect(justApplied?.position).not.toBeNull();
  const moved = Math.hypot(
    justApplied!.position!.x - positionBefore.x,
    justApplied!.position!.y - positionBefore.y,
    justApplied!.position!.z - positionBefore.z,
  );
  expect(moved).toBeLessThan(8);

  const appliedTime = justApplied!.timeS;
  await expect.poll(async () => {
    await page.evaluate(() => {
      (window as unknown as { __AETHER_TEST__?: { advance: (seconds: number) => number } }).__AETHER_TEST__?.advance(0.25);
    });
    return (await debug(page))?.timeS ?? 0;
  }).toBeGreaterThan(appliedTime);
  const early = await debug(page);
  expect(early?.armed).toBe(true);
  const earlyWind = Math.hypot(early!.windNed.x, early!.windNed.y, early!.windNed.z);
  expect(earlyWind).toBeLessThan(2);

  await expect.poll(async () => {
    await page.evaluate(() => {
      (window as unknown as { __AETHER_TEST__?: { advance: (seconds: number) => number } }).__AETHER_TEST__?.advance(3.05);
    });
    return (await debug(page))?.presetId;
  }).toBe("rain");
  const settled = await debug(page);
  expect(settled?.armed).toBe(true);
  expect(settled!.timeS).toBeGreaterThan(justApplied!.timeS + 2.9);
  const settledWind = Math.hypot(settled!.windNed.x, settled!.windNed.y, settled!.windNed.z);
  expect(settledWind).toBeGreaterThan(earlyWind + 0.5);
  await expect.poll(async () => (await debug(page))?.particleCount ?? 0).toBeGreaterThan(0);

  await page.evaluate(() => {
    (window as unknown as { __AETHER_TEST__?: { advance: (seconds: number) => number } }).__AETHER_TEST__?.advance(0.8);
  });
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "Backspace", bubbles: true }));
  });
  await expect.poll(async () => (await debug(page))?.timeS ?? 1).toBeLessThan(0.2);
  expect((await debug(page))?.presetId).toBe("rain");
  expect((await debug(page))?.weatherPresetId).toBe("rain");
});
