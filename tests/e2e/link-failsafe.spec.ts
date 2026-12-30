import { expect, test, type Page } from "@playwright/test";

async function hook<T>(page: Page, fn: string, arg?: unknown): Promise<T> {
  return page.evaluate(
    ({ fn, arg }) => {
      const api = (window as unknown as { __aetherTest?: Record<string, (value?: unknown) => unknown> }).__aetherTest;
      return api?.[fn]?.(arg) as T;
    },
    { fn, arg },
  );
}

async function debug(page: Page) {
  return page.evaluate(() => (window as unknown as {
    __AETHER_DEBUG__?: {
      armed?: boolean;
      rthActive?: boolean;
      failsafePhase?: string;
      position?: { x: number; y: number; z: number };
      velocity?: { x: number; y: number; z: number };
    };
  }).__AETHER_DEBUG__);
}

async function armAndClimb(page: Page): Promise<void> {
  await page.goto("/?test=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 30000 }).toBe("true");
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("osd")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByTestId("osd-rec")).toHaveText("REC", { timeout: 15000 });
  const groundZ = (await debug(page))?.position?.z ?? 0;
  await page.keyboard.down("KeyR");
  await hook(page, "advance", 2.5);
  await expect.poll(async () => groundZ - ((await debug(page))?.position?.z ?? groundZ), { timeout: 15000 }).toBeGreaterThan(2);
  await page.keyboard.up("KeyR");
}

async function flyForward(page: Page, metres: number): Promise<void> {
  const start = (await debug(page))?.position;
  await page.keyboard.down("KeyW");
  await hook(page, "advance", 6);
  await expect.poll(async () => {
    const pos = (await debug(page))?.position;
    if (!pos || !start) return 0;
    return Math.hypot(pos.x - start.x, pos.y - start.y);
  }, { timeout: 20000 }).toBeGreaterThan(metres);
  await page.keyboard.up("KeyW");
}

test("link quality HUD, failsafe RTH, restore, and cancel", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await armAndClimb(page);
  await flyForward(page, 55);

  await expect(page.locator("#osd-signal")).toHaveAttribute("data-tone", "good");
  await expect(page.locator("#osd-signal")).toHaveAttribute("data-bars", "4");

  await hook(page, "setLinkQuality", 0.3);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Weak signal");
  await expect(page.getByTestId("osd-prompt")).toHaveClass(/osd-warn/);
  await expect(page.locator("#osd-signal")).toHaveAttribute("data-tone", "weak");
  const weakBars = Number(await page.locator("#osd-signal").getAttribute("data-bars"));
  expect(weakBars).toBeLessThan(4);

  await hook(page, "setLinkQuality", 0);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Signal lost");
  await expect(page.getByTestId("osd-prompt")).toHaveClass(/osd-critical/);
  await expect(page.locator("#osd-signal")).toHaveAttribute("data-tone", "critical");
  await hook(page, "advance", 4);
  await expect.poll(async () => (await debug(page))?.rthActive, { timeout: 8000 }).toBe(true);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Failsafe RTH");

  const phases = new Set<string>();
  for (let i = 0; i < 8; i++) {
    const phase = (await debug(page))?.failsafePhase;
    if (phase) phases.add(phase);
    await hook(page, "advance", 0.4);
  }
  expect([...phases].some((phase) => phase === "rth-retrace" || phase === "rth-climb" || phase === "rth-cruise")).toBe(true);

  await hook(page, "setLinkQuality", 1);
  await expect(page.getByTestId("osd-prompt")).toHaveText(/Signal restored — press G to cancel RTH/);
  expect((await debug(page))?.rthActive).toBe(true);
  await page.keyboard.press("KeyG");
  await expect.poll(async () => (await debug(page))?.rthActive).toBe(false);

  const before = (await debug(page))?.position?.z ?? 0;
  await page.keyboard.down("KeyR");
  await hook(page, "advance", 1.5);
  await expect.poll(async () => before - ((await debug(page))?.position?.z ?? before), { timeout: 8000 }).toBeGreaterThan(0.6);
  await page.keyboard.up("KeyR");
  expect((await debug(page))?.armed).toBe(true);
});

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

async function setPad(page: Page, throttle: number, button?: number, down = false): Promise<void> {
  await page.evaluate(
    ({ throttle, button, down }) => {
      const pad = (window as unknown as {
        __mockPad: { axes: number[]; buttons: { pressed: boolean; value: number }[]; timestamp: number };
      }).__mockPad;
      pad.axes[1] = throttle;
      if (button !== undefined) {
        pad.buttons[button]!.pressed = down;
        pad.buttons[button]!.value = down ? 1 : 0;
      }
      pad.timestamp += 1;
    },
    { throttle, button, down },
  );
}

async function armPad(page: Page): Promise<void> {
  await page.goto("/?test=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 30000 }).toBe("true");
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("osd")).toBeVisible();
  await setPad(page, 1);
  await expect(page.getByTestId("osd-armed")).toHaveText("Motors locked", { timeout: 15000 });
  await setPad(page, 1, 0, true);
  await expect.poll(async () => (await debug(page))?.armed, { timeout: 15000 }).toBe(true);
  await setPad(page, 1, 0, false);
  await setPad(page, -1);
  const groundZ = (await debug(page))?.position?.z ?? 0;
  await hook(page, "advance", 2.5);
  await expect.poll(async () => groundZ - ((await debug(page))?.position?.z ?? groundZ), { timeout: 15000 }).toBeGreaterThan(2);
  await setPad(page, 0);
}

async function disconnectPad(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __padConnected: boolean }).__padConnected = false;
    const event = new Event("gamepaddisconnected") as Event & { gamepad: unknown };
    event.gamepad = (window as unknown as { __mockPad: unknown }).__mockPad;
    window.dispatchEvent(event);
  });
}

async function reconnectPad(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __padConnected: boolean }).__padConnected = true;
    const pad = (window as unknown as { __mockPad: { axes: number[]; timestamp: number } }).__mockPad;
    pad.timestamp += 1;
    const event = new Event("gamepadconnected") as Event & { gamepad: unknown };
    event.gamepad = pad;
    window.dispatchEvent(event);
  });
}

test("pad disconnect under 3.5 s resumes, and over 3.5 s starts RTH", async ({ page }) => {
  test.setTimeout(240_000);
  await mockPad(page);
  await armPad(page);

  await disconnectPad(page);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Controller disconnected", { timeout: 15000 });
  expect((await debug(page))?.armed).toBe(true);
  await hook(page, "advance", 1.2);
  expect((await debug(page))?.rthActive).toBe(false);
  await reconnectPad(page);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Controller reconnected — centre throttle", { timeout: 15000 });
  await setPad(page, 0);
  await hook(page, "advance", 0.2);
  await setPad(page, -1);
  const resumedZ = (await debug(page))?.position?.z ?? 0;
  await hook(page, "advance", 1.5);
  await expect.poll(async () => resumedZ - ((await debug(page))?.position?.z ?? resumedZ), { timeout: 8000 }).toBeGreaterThan(0.4);
  await setPad(page, 0);

  await disconnectPad(page);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Controller disconnected", { timeout: 15000 });
  await hook(page, "advance", 4);
  await expect.poll(async () => (await debug(page))?.rthActive, { timeout: 8000 }).toBe(true);
  expect((await debug(page))?.armed).toBe(true);
  await reconnectPad(page);
  await expect(page.getByTestId("osd-prompt")).toHaveText(/Signal restored — press △ to cancel RTH/);
  await setPad(page, 0, 3, true);
  await hook(page, "advance", 0.2);
  await setPad(page, 0, 3, false);
  await hook(page, "advance", 0.2);
  await expect.poll(async () => (await debug(page))?.rthActive).toBe(false);
  await setPad(page, 0);
  await hook(page, "advance", 0.2);
  await setPad(page, -1);
  const afterZ = (await debug(page))?.position?.z ?? 0;
  await hook(page, "advance", 1.5);
  await expect.poll(async () => afterZ - ((await debug(page))?.position?.z ?? afterZ), { timeout: 8000 }).toBeGreaterThan(0.4);
  await setPad(page, 0);
});

for (const mode of ["normal", "sport", "acro"] as const) {
for (const [label, axis] of [["0%", -1], ["50%", 0], ["100%", 1]] as const) {
  test(`reconnect at ${label} throttle holds altitude in ${mode} until the stick is centred`, async ({ page }) => {
    test.setTimeout(180_000);
    await mockPad(page);
    await armPad(page);
    if (mode !== "normal") await hook(page, "setFlightMode", mode);
    await disconnectPad(page);
    await expect(page.getByTestId("osd-prompt")).toHaveText(
      mode === "acro" ? "Controller disconnected — switched to Normal" : "Controller disconnected",
      { timeout: 15000 },
    );
    await setPad(page, 0);
    await hook(page, "advance", 1.2);
    await expect.poll(async () => Math.abs((await debug(page))?.velocity?.z ?? 1), { timeout: 8000 }).toBeLessThan(0.15);
    const before = (await debug(page))?.position?.z ?? 0;
    await page.evaluate((throttle) => {
      const pad = (window as unknown as { __mockPad: { axes: number[]; timestamp: number } }).__mockPad;
      pad.axes[1] = throttle;
      pad.timestamp += 1;
      (window as unknown as { __padConnected: boolean }).__padConnected = true;
    }, axis);
    await reconnectPad(page);
    await expect(page.getByTestId("osd-prompt")).toHaveText("Controller reconnected — centre throttle", { timeout: 15000 });
    await page.evaluate((throttle) => {
      const pad = (window as unknown as { __mockPad: { axes: number[]; timestamp: number } }).__mockPad;
      pad.axes[1] = throttle;
      pad.timestamp += 1;
    }, axis);
    await hook(page, "advance", 2);
    const after = (await debug(page))?.position?.z ?? before;
    expect(Math.abs(before - after)).toBeLessThanOrEqual(0.3);
    expect((await debug(page))?.armed).toBe(true);
  });
}
}

test("a replacement pad at a new index restores control", async ({ page }) => {
  test.setTimeout(180_000);
  await mockPad(page);
  await armPad(page);
  await disconnectPad(page);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Controller disconnected", { timeout: 15000 });
  await page.evaluate(() => {
    const pad = (window as unknown as {
      __mockPad: { id: string; index: number; axes: number[]; timestamp: number; connected: boolean };
    }).__mockPad;
    pad.id = "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc) reconnected";
    pad.index = 1;
    pad.axes[1] = 0;
    pad.connected = true;
    pad.timestamp += 1;
    (window as unknown as { __padConnected: boolean }).__padConnected = true;
    const event = new Event("gamepadconnected") as Event & { gamepad: unknown };
    event.gamepad = pad;
    window.dispatchEvent(event);
  });
  await expect(page.getByTestId("osd-prompt")).toHaveText("Controller reconnected — centre throttle", { timeout: 15000 });
  await hook(page, "advance", 0.3);
  expect((await debug(page))?.armed).toBe(true);
  expect((await debug(page))?.rthActive).toBe(false);
});

test("Manual pad loss levels the aircraft before failsafe RTH", async ({ page }) => {
  test.setTimeout(180_000);
  await mockPad(page);
  await armPad(page);
  await hook(page, "setFlightMode", "acro");
  await page.evaluate(() => {
    const api = (window as unknown as {
      __aetherTest?: {
        placeAircraft: (north: number, east: number, down: number) => void;
        setBodyAttitude: (pitch: number, roll: number) => void;
      };
    }).__aetherTest;
    api?.placeAircraft(0, 0, -70);
    api?.setBodyAttitude(116, 0);
  });
  const before = (await debug(page))?.position?.z ?? -70;
  await disconnectPad(page);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Controller disconnected — switched to Normal", { timeout: 15000 });
  await hook(page, "advance", 1.5);
  const attitude = await page.evaluate(() =>
    (window as unknown as { __aetherTest?: { attitude: () => { pitchDeg: number; rollDeg: number } } }).__aetherTest?.attitude(),
  );
  expect(Math.abs(attitude?.pitchDeg ?? 180)).toBeLessThan(25);
  expect(Math.abs(attitude?.rollDeg ?? 180)).toBeLessThan(25);
  const after = (await debug(page))?.position?.z ?? before;
  expect(after - before).toBeLessThanOrEqual(10);
  expect((await debug(page))?.armed).toBe(true);
});

