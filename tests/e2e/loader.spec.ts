import { expect, test } from "@playwright/test";

test("loader paints before the app script and respects reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route(/\/src\/main\.ts|\/assets\/index-.*\.js/, (route) => route.abort());
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const loader = page.getByTestId("boot-loader");
  await expect(loader).toBeVisible();
  await expect(loader.getByRole("heading", { name: "Aether FPV" })).toBeVisible();
  await expect(page.getByTestId("boot-stage")).toHaveText("Downloading map");
  const motion = await page.locator(".boot-prop").first().evaluate((node) => getComputedStyle(node).animationName);
  expect(motion).toBe("none");
});

test("loader progress is monotonic, reaches 100, and hands off to the menu", async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/");
  await expect(page.getByTestId("boot-loader")).toBeVisible();
  const samples: number[] = [];
  const stages = new Set<string>();
  await expect
    .poll(async () => {
      const sample = await page.evaluate(() => ({
        percent: Number(document.body.dataset.bootPercent ?? "0"),
        stage: document.getElementById("boot-stage")?.textContent ?? "",
        ready: document.body.dataset.simReady === "true",
      }));
      samples.push(sample.percent);
      if (sample.stage) stages.add(sample.stage);
      return sample.ready;
    }, { timeout: 240_000 })
    .toBe(true);
  for (let i = 1; i < samples.length; i++) {
    expect(samples[i], `progress went backwards at sample ${i}`).toBeGreaterThanOrEqual(samples[i - 1] ?? 0);
  }
  expect(samples[samples.length - 1]).toBe(100);
  expect(stages.has("Downloading map") || stages.has("Compiling graphics") || stages.has("Warming physics")).toBe(true);
  await expect(page.getByTestId("boot-loader")).toBeHidden();
  await expect(page.getByRole("heading", { name: "Aether FPV" })).toBeVisible();
  await expect(page.getByTestId("fly-button")).toBeVisible();
  expect(errors, errors.join("\n")).toEqual([]);
});

test("load manifest lists relative asset paths and byte sizes", async ({ page }) => {
  const response = await page.request.get("/data/load-manifest.json");
  expect(response.ok()).toBe(true);
  const manifest = (await response.json()) as { assets: Array<{ path: string; bytes: number }> };
  expect(manifest.assets.length).toBeGreaterThan(4);
  expect(manifest.assets.every((asset) => asset.bytes > 0 && !asset.path.startsWith("/"))).toBe(true);
});
