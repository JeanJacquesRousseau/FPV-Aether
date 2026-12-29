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
    (window as unknown as { __mockPad: typeof pad; __padConnected: boolean }).__mockPad = pad;
    (window as unknown as { __padConnected: boolean }).__padConnected = true;
    navigator.getGamepads = () =>
      ((window as unknown as { __padConnected: boolean }).__padConnected ? [pad as unknown as Gamepad] : []);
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

const debug = (page: Page) =>
  page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { timeS: number; paused: boolean; armed: boolean } }).__AETHER_DEBUG__);

async function disconnect(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __padConnected: boolean }).__padConnected = false;
    const event = new Event("gamepaddisconnected") as Event & { gamepad: unknown };
    event.gamepad = (window as unknown as { __mockPad: unknown }).__mockPad;
    window.dispatchEvent(event);
  });
}

async function reconnect(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __padConnected: boolean }).__padConnected = true;
    const event = new Event("gamepadconnected") as Event & { gamepad: unknown };
    event.gamepad = (window as unknown as { __mockPad: unknown }).__mockPad;
    window.dispatchEvent(event);
  });
}

test("paused disconnect and reconnect keep physics time frozen", async ({ page }) => {
  await mockPad(page);
  await page.goto("/?dev=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("fly-button").click();
  await page.waitForTimeout(400);
  await press(page, 9, true);
  await expect(page.getByTestId("weather-panel")).toBeVisible();
  await press(page, 9, false);
  const opened = await debug(page);
  expect(opened?.paused).toBe(true);
  await disconnect(page);
  await page.waitForTimeout(800);
  const lost = await debug(page);
  expect(lost?.paused).toBe(true);
  expect(lost?.timeS).toBe(opened?.timeS);
  await expect(page.getByTestId("input-hint")).toHaveText("CONNECT CONTROLLER / PRESS ANY BUTTON");
  await reconnect(page);
  await page.waitForTimeout(800);
  const back = await debug(page);
  expect(back?.paused).toBe(true);
  expect(back?.timeS).toBe(opened?.timeS);
});

test("unarmed disconnect shows the reconnect prompt", async ({ page }) => {
  await mockPad(page);
  await page.goto("/?dev=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("fly-button").click();
  await page.waitForTimeout(500);
  const before = await debug(page);
  expect(before?.armed).toBe(false);
  await disconnect(page);
  await expect(page.getByTestId("input-hint")).toHaveText("CONNECT CONTROLLER / PRESS ANY BUTTON");
  expect((await debug(page))?.armed).toBe(false);
});
