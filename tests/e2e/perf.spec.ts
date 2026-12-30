import { expect, test } from "@playwright/test";

const p99Budget = Number(process.env.AETHER_PERF_P99_MS ?? 33);
const maxBudget = Number(process.env.AETHER_PERF_MAX_MS ?? 50);

test("flight stays inside frame budgets and does not compile or fetch after arming", async ({ page }) => {
  test.setTimeout(240_000);
  const fetches: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (/\/maps\/|malecon|textures\/|\.webp|\.bin/.test(url)) fetches.push(url);
  });
  await page.goto("/?skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: 180_000 }).toBe("true");
  const before = await page.evaluate(() => {
    const read = (window as unknown as { __aetherRendererInfo?: () => { programs: number; textures: number } }).__aetherRendererInfo;
    return read?.() ?? { programs: 0, textures: 0 };
  });
  fetches.length = 0;
  await page.getByTestId("fly-button").click();
  await expect(page.locator("body")).toHaveClass(/flying/);
  await page.keyboard.press("Enter");
  await page.keyboard.down("KeyW");
  const frames = await page.evaluate(async () => {
    const samples: number[] = [];
    let last = performance.now();
    await new Promise<void>((resolve) => {
      const tick = (now: number) => {
        samples.push(now - last);
        last = now;
        if (samples.length >= 180) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    return samples.slice(1);
  });
  await page.keyboard.up("KeyW");
  await page.keyboard.press("KeyH");
  await page.waitForTimeout(300);
  await page.keyboard.press("KeyC");
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => {
    const read = (window as unknown as { __aetherRendererInfo?: () => { programs: number; textures: number } }).__aetherRendererInfo;
    return read?.() ?? { programs: 0, textures: 0 };
  });
  const sorted = [...frames].sort((a, b) => a - b);
  const p99 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))] ?? 0;
  const max = sorted[sorted.length - 1] ?? 0;
  expect(after.programs, `programs ${before.programs} -> ${after.programs}`).toBeLessThanOrEqual(before.programs);
  expect(after.textures, `textures ${before.textures} -> ${after.textures}`).toBeLessThanOrEqual(before.textures);
  expect(fetches, fetches.join("\n")).toEqual([]);
  expect(p99, `p99 ${p99.toFixed(1)} ms`).toBeLessThanOrEqual(p99Budget);
  expect(max, `max ${max.toFixed(1)} ms`).toBeLessThanOrEqual(maxBudget);
});
