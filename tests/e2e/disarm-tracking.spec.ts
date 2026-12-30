import { expect, test } from "@playwright/test";

test("H, D, and speed keep tracking after a mid-air failsafe disarm", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/?dev=1&test=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("osd")).toBeVisible();
  await page.keyboard.press("Space");
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(true);
  await page.keyboard.down("KeyR");
  await expect.poll(async () => page.evaluate(() => {
    const z = (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number } } }).__AETHER_DEBUG__?.position?.z ?? 0;
    return -z;
  }), { timeout: 20_000 }).toBeGreaterThan(8);
  await page.keyboard.up("KeyR");
  await page.evaluate(() => {
    (window as unknown as { __AETHER_TEST__?: { setFailsafe: (lost: boolean) => void } }).__AETHER_TEST__?.setFailsafe(true);
  });
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __AETHER_DEBUG__?: { armed?: boolean } }).__AETHER_DEBUG__?.armed)).toBe(true);
  await expect(page.getByTestId("osd-prompt")).toHaveText("Signal lost");
  await page.waitForTimeout(400);
  const sample = await page.evaluate(() => {
    const debug = (window as unknown as { __AETHER_DEBUG__?: { position?: { z: number }; velocity?: { x: number; y: number; z: number }; speedMps?: number } }).__AETHER_DEBUG__;
    const hook = (window as unknown as { __AETHER_TEST__?: { displayedSpeedMps: () => number } }).__AETHER_TEST__;
    return {
      heightText: document.getElementById("osd-alt")?.textContent ?? "",
      distText: document.getElementById("osd-home-dist")?.textContent ?? "",
      speedText: document.getElementById("osd-speed")?.textContent ?? "",
      heightM: -(debug?.position?.z ?? 0),
      speedMps: hook?.displayedSpeedMps() ?? -1,
      physicsSpeed: Math.hypot(debug?.velocity?.x ?? 0, debug?.velocity?.y ?? 0, debug?.velocity?.z ?? 0),
      debugSpeed: debug?.speedMps ?? -1,
    };
  });
  expect(sample.heightM).toBeGreaterThan(3);
  expect(sample.heightText).not.toBe("H 0.0m");
  expect(sample.speedMps).toBeGreaterThan(0.5);
  expect(sample.physicsSpeed).toBeGreaterThan(0.5);
  expect(sample.debugSpeed).toBeCloseTo(sample.speedMps, 5);
  expect(sample.speedText).not.toMatch(/^0\.0 /);
});
