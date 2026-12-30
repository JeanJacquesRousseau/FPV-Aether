import { expect, test, type Page } from "@playwright/test";

async function waitForSim(page: Page): Promise<void> {
  await expect
    .poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 60_000 })
    .toBe("true");
}

async function flyReady(page: Page): Promise<void> {
  await page.goto("/");
  await waitForSim(page);
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("osd")).toBeVisible();
  await expect(page.getByTestId("loading-map")).toBeHidden({ timeout: 45_000 });
}

async function pressSpaceAndMeasure(page: Page): Promise<{
  latencyMs: number;
  promptLatencyMs: number;
  budgetMs: number;
  armed: boolean;
  prompt: string;
}> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __ARM_E2E__?: {
        keydownAt: number | null;
        armedAt: number | null;
        promptAt: number | null;
        frames: number[];
      };
    };
    w.__ARM_E2E__ = { keydownAt: null, armedAt: null, promptAt: null, frames: [] };
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.code === "Space" && !event.repeat && w.__ARM_E2E__ && w.__ARM_E2E__.keydownAt == null) {
          w.__ARM_E2E__.keydownAt = performance.now();
        }
      },
      true,
    );
    let last = performance.now();
    const watch = (now: number) => {
      const trace = w.__ARM_E2E__;
      if (trace) {
        trace.frames.push(now - last);
        last = now;
        if (trace.keydownAt != null) {
          const debug = (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__;
          const prompt = `${document.querySelector("[data-testid=osd-prompt]")?.textContent ?? ""} ${document.querySelector("[data-testid=osd-armed]")?.textContent ?? ""}`;
          if (trace.armedAt == null && (debug?.armed === true || debug?.armed === false && /Motors locked/.test(prompt) && trace.promptAt == null)) {
            // armedAt is filled below from the live armed flag.
          }
          if (debug?.armed === true && trace.armedAt == null) trace.armedAt = performance.now();
          if (debug?.armed === false && /Motors locked/.test(prompt) && trace.armedAt == null && trace.keydownAt != null) {
            trace.armedAt = performance.now();
          }
          if (/Motors armed|Motors locked|Lower throttle to arm|Aircraft not level/.test(prompt) && trace.promptAt == null) {
            trace.promptAt = performance.now();
          }
        }
      }
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });

  await page.keyboard.down("Space");
  await page.keyboard.up("Space");

  const deadline = Date.now() + 90_000;
  let snap = {
    keydownAt: 0,
    armedAt: null as number | null,
    promptAt: null as number | null,
    frames: [] as number[],
    armed: false,
    prompt: "",
  };
  while (Date.now() < deadline) {
    snap = await page.evaluate(() => {
      const trace = (window as unknown as {
        __ARM_E2E__?: { keydownAt: number | null; armedAt: number | null; promptAt: number | null; frames: number[] };
      }).__ARM_E2E__;
      const debug = (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__;
      return {
        keydownAt: trace?.keydownAt ?? 0,
        armedAt: trace?.armedAt ?? null,
        promptAt: trace?.promptAt ?? null,
        frames: trace?.frames ?? [],
        armed: debug?.armed === true,
        prompt: `${document.querySelector("[data-testid=osd-prompt]")?.textContent ?? ""} ${document.querySelector("[data-testid=osd-armed]")?.textContent ?? ""}`.trim(),
      };
    });
    if (snap.armedAt != null && snap.promptAt != null) break;
    await page.waitForTimeout(20);
  }
  const recent = snap.frames.slice(-4);
  const frame = Math.max(16, ...recent, 0);
  return {
    latencyMs: snap.armedAt != null ? snap.armedAt - snap.keydownAt : Number.POSITIVE_INFINITY,
    promptLatencyMs: snap.promptAt != null ? snap.promptAt - snap.keydownAt : Number.POSITIVE_INFINITY,
    budgetMs: Math.max(50, frame * 2),
    armed: snap.armed,
    prompt: snap.prompt,
  };
}

test.describe("instant arm feedback", () => {
  test("Space arms and disarms on the next frames with DJI prompts", async ({ page }) => {
    test.setTimeout(300_000);
    await flyReady(page);
    await expect(page.getByTestId("osd-armed")).toHaveText("Motors locked", { timeout: 45_000 });

    const arm = await pressSpaceAndMeasure(page);
    expect(arm.armed).toBe(true);
    expect(arm.promptLatencyMs).toBeLessThan(Number.POSITIVE_INFINITY);
    expect(arm.latencyMs).toBeLessThanOrEqual(arm.budgetMs);
    expect(arm.promptLatencyMs).toBeLessThanOrEqual(arm.budgetMs);

    const disarm = await pressSpaceAndMeasure(page);
    expect(disarm.armed).toBe(false);
    expect(disarm.promptLatencyMs).toBeLessThan(Number.POSITIVE_INFINITY);
    expect(disarm.latencyMs).toBeLessThanOrEqual(disarm.budgetMs);
  });

  test("holding Space does not double-toggle", async ({ page }) => {
    test.setTimeout(180_000);
    await flyReady(page);
    await page.keyboard.down("Space");
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed), { timeout: 60_000 }).toBe(true);
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(true);
    await page.keyboard.up("Space");
  });

  test("refuses arm with throttle high and when tilted", async ({ page }) => {
    test.setTimeout(300_000);
    await flyReady(page);

    await page.keyboard.down("KeyR");
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { throttle?: number } }).__AETHER_DEBUG__?.throttle ?? 0), { timeout: 60_000 }).toBeGreaterThan(0.05);
    await page.keyboard.up("KeyR");
    await page.keyboard.down("Space");
    await page.keyboard.up("Space");
    await expect.poll(async () => `${await page.getByTestId("osd-armed").innerText()} ${await page.getByTestId("osd-prompt").innerText()}`, { timeout: 60_000 }).toMatch(/Lower throttle to arm/);
    expect(await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(false);

    await page.keyboard.down("KeyF");
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { throttle?: number } }).__AETHER_DEBUG__?.throttle ?? 1), { timeout: 90_000 }).toBeLessThanOrEqual(0.05);
    await page.keyboard.up("KeyF");
    await page.evaluate(() => {
      (window as unknown as { __AETHER_TEST__?: { setBodyAttitude: (pitch: number, roll: number) => void } }).__AETHER_TEST__?.setBodyAttitude(0, 40);
    });
    await page.keyboard.down("Space");
    await page.keyboard.up("Space");
    await expect.poll(async () => `${await page.getByTestId("osd-armed").innerText()} ${await page.getByTestId("osd-prompt").innerText()}`, { timeout: 60_000 }).toMatch(/Aircraft not level/);
    expect(await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(false);
  });

  test("a water crash keeps the Aircraft crashed in water prompt", async ({ page }) => {
    test.setTimeout(180_000);
    await flyReady(page);
    await page.keyboard.down("Space");
    await page.keyboard.up("Space");
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed), { timeout: 60_000 }).toBe(true);

    const heightM = async () => {
      const z = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number } } }).__AETHER_DEBUG__?.position?.z ?? 0);
      return -z;
    };
    await page.keyboard.down("KeyR");
    await expect.poll(heightM, { timeout: 60_000 }).toBeGreaterThan(6);
    await page.keyboard.up("KeyR");

    const start = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { x: number; y: number } } }).__AETHER_DEBUG__?.position);
    await page.keyboard.down("KeyW");
    await expect.poll(async () => {
      const pos = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { position?: { x: number; y: number } } }).__AETHER_DEBUG__?.position);
      return Math.hypot((pos?.x ?? 0) - (start?.x ?? 0), (pos?.y ?? 0) - (start?.y ?? 0));
    }, { timeout: 90_000 }).toBeGreaterThan(180);
    await page.keyboard.up("KeyW");

    await page.keyboard.down("KeyF");
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { crashHint?: string | null } }).__AETHER_DEBUG__?.crashHint ?? ""), { timeout: 90_000 }).toMatch(/^CRASH/);
    await page.keyboard.up("KeyF");
    const crashHint = await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { crashHint?: string | null } }).__AETHER_DEBUG__?.crashHint ?? "");
    expect(crashHint).toBe("CRASH: WATER");

    await expect.poll(async () => page.getByTestId("osd-prompt").innerText(), { timeout: 30_000 }).toBe("Aircraft crashed in water");
    await expect(page.getByTestId("osd-prompt")).not.toHaveText("Reset needed");
  });

  test("Space while loading refuses and does not auto-arm when ready", async ({ page }) => {
    test.setTimeout(180_000);
    await flyReady(page);
    await page.evaluate(() => {
      (window as unknown as { __AETHER_TEST__?: { setWorldReadyHold: (hold: boolean) => void } }).__AETHER_TEST__?.setWorldReadyHold(true);
    });
    await page.keyboard.down("Space");
    await page.keyboard.up("Space");
    await expect.poll(async () => `${await page.getByTestId("osd-armed").innerText()} ${await page.getByTestId("osd-prompt").innerText()}`, { timeout: 30_000 }).toMatch(/Loading… press Space when ready/);
    expect(await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(false);
    await page.evaluate(() => {
      (window as unknown as { __AETHER_TEST__?: { setWorldReadyHold: (hold: boolean) => void } }).__AETHER_TEST__?.setWorldReadyHold(false);
    });
    await expect(page.getByTestId("loading-map")).toBeHidden({ timeout: 45_000 });
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(false);
    await page.keyboard.down("Space");
    await page.keyboard.up("Space");
    await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed), { timeout: 60_000 }).toBe(true);
  });
});
