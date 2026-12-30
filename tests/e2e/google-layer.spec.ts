import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const tileGlb = readFileSync(join(root, "tests/e2e/fixtures/mock-google-tile.glb"));

const MOCK_TILESET = {
  asset: { version: "1.1" },
  geometricError: 500,
  root: {
    transform: [
      0.9590819815273957, 0.28312850917822513, 0, 0,
      0.1984324716063122, -0.6721788936760212, 0.7133022424671679, 0,
      0.2019562005032141, -0.6841153281333462, -0.7008565551461367, 0,
      1267793.0812132987, -4294578.11940574, 4526808.509663661, 1,
    ],
    boundingVolume: { sphere: [0, 0, 0, 250] },
    geometricError: 0,
    refine: "REPLACE",
    content: { uri: "https://tile.googleapis.com/v1/3dtiles/mock/tile.glb?session=mock-session" },
  },
};

async function mockGoogle(page: Page, options: { rootStatus?: number; tileStatus?: number } = {}): Promise<{ roots: string[] }> {
  const roots: string[] = [];
  await page.route(/googleapis\.com|google\.com\/maps/, async (route) => {
    const url = route.request().url();
    if (url.includes("/v1/3dtiles/root.json")) {
      roots.push(url);
      const status = options.rootStatus ?? 200;
      if (status !== 200) {
        await route.fulfill({ status, body: "root failed" });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(MOCK_TILESET),
      });
      return;
    }
    const status = options.tileStatus ?? 200;
    if (status !== 200) {
      await route.fulfill({ status, body: "tile failed" });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "model/gltf-binary",
      body: tileGlb,
    });
  });
  return { roots };
}

async function enableMockKey(page: Page): Promise<void> {
  await page.getByTestId("settings-toggle").click();
  await page.locator("#google-key").fill("test-google-key");
  await page.locator("#save-keys").click();
  await page.getByTestId("settings-toggle").click();
}

test("attribution DOM nodes stay stable across frames", async ({ page }) => {
  await mockGoogle(page);
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("location-selector").selectOption("montreal");
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("attribution")).toBeVisible();
  await page.evaluate(() => {
    const node = document.querySelector("[data-testid=attribution]")!.firstElementChild as HTMLElement & { stable?: boolean };
    node.stable = true;
  });
  await page.waitForTimeout(600);
  const stable = await page.evaluate(() => {
    const node = document.querySelector("[data-testid=attribution]")!.firstElementChild as HTMLElement & { stable?: boolean };
    return node.stable === true;
  });
  expect(stable).toBe(true);
});

test("Google logo loads once and stays loaded while the layer is visible", async ({ page }) => {
  await mockGoogle(page);
  let logoRequests = 0;
  page.on("request", (request) => {
    if (request.url().includes("google-maps-logo")) logoRequests += 1;
  });
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("location-selector").selectOption("montreal");
  await enableMockKey(page);
  await page.getByTestId("fly-button").click();
  await page.getByTestId("google-toggle").click();
  const logo = page.locator("[data-testid=attribution] > img");
  await expect(logo).toBeVisible({ timeout: 15_000 });
  await expect(logo).toHaveAttribute("alt", "Google Maps");
  await expect.poll(async () => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  const handle = await logo.elementHandle();
  await page.waitForTimeout(600);
  expect(await handle!.evaluate((img) => img.isConnected)).toBe(true);
  expect(logoRequests).toBe(1);
});

test("hiding Google restores every open-data mesh and switching worlds disposes the layer", async ({ page }) => {
  await mockGoogle(page);
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("location-selector").selectOption("montreal");
  await enableMockKey(page);
  await page.getByTestId("fly-button").click();
  await page.getByTestId("google-toggle").click();
  await expect.poll(async () => page.evaluate(() => document.body.dataset.googleVisible)).toBe("true");
  await expect(page.locator("[data-testid=attribution] > img")).toBeVisible();

  await page.getByTestId("google-toggle").click();
  await expect.poll(async () => page.evaluate(() => document.body.dataset.googleVisible)).toBe("false");
  await page.waitForTimeout(500);
  const hidden = await page.evaluate(() => ({
    google: document.body.dataset.googleVisible,
    open: document.body.dataset.openDataVisible,
    meshes: document.body.dataset.openDataMeshes,
    logo: Boolean(document.querySelector("[data-testid=attribution] img")),
  }));
  expect(hidden.google).toBe("false");
  expect(hidden.open).toBe("true");
  expect(hidden.logo).toBe(false);
  const [visible, total] = (hidden.meshes ?? "0/0").split("/").map(Number);
  expect(total).toBeGreaterThan(0);
  expect(visible).toBe(total);

  await page.getByTestId("google-toggle").click();
  await expect.poll(async () => page.evaluate(() => document.body.dataset.googleVisible)).toBe("true");
  await page.getByTestId("menu-toggle").click();
  await page.getByTestId("location-selector").selectOption("cabarete");
  await expect(page.getByTestId("location-selector")).toHaveValue("cabarete");
  await page.waitForTimeout(1500);
  const switched = await page.evaluate(() => ({
    google: document.body.dataset.googleVisible,
    open: document.body.dataset.openDataVisible,
    meshes: document.body.dataset.openDataMeshes,
    logo: Boolean(document.querySelector("[data-testid=attribution] img")),
    text: document.querySelector("[data-testid=attribution]")!.textContent ?? "",
  }));
  expect(switched.google).toBe("false");
  expect(switched.open).toBe("true");
  expect(switched.logo).toBe(false);
  expect(switched.text).not.toContain("Google Maps");
  const [switchedVisible, switchedTotal] = (switched.meshes ?? "0/0").split("/").map(Number);
  expect(switchedTotal).toBeGreaterThan(0);
  expect(switchedVisible).toBe(switchedTotal);
});

for (const status of [401, 403, 429]) {
  test(`root ${status} shows a fallback notice and disables the Google button`, async ({ page }) => {
    const mocked = await mockGoogle(page, { rootStatus: status });
    await page.goto("/?dev=1&skipMenu=1");
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    await page.getByTestId("location-selector").selectOption("montreal");
    await enableMockKey(page);
    await page.getByTestId("fly-button").click();
    await page.getByTestId("google-toggle").click();
    await expect(page.getByTestId("map-banner")).toBeVisible();
    await expect(page.getByTestId("map-banner")).toContainText("Showing open-data map");
    await expect(page.getByTestId("google-toggle")).toBeDisabled();
    const rootsAfterFailure = mocked.roots.length;
    await page.getByTestId("google-toggle").click({ force: true });
    await page.waitForTimeout(400);
    expect(mocked.roots.length).toBe(rootsAfterFailure);
  });

  test(`child tile ${status} shows a fallback notice and disables the Google button`, async ({ page }) => {
    await mockGoogle(page, { tileStatus: status });
    await page.goto("/?dev=1&skipMenu=1");
    await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
    await page.getByTestId("location-selector").selectOption("montreal");
    await enableMockKey(page);
    await page.getByTestId("fly-button").click();
    await page.getByTestId("google-toggle").click();
    await expect(page.getByTestId("map-banner")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("map-banner")).toContainText("Showing open-data map");
    await expect(page.getByTestId("google-toggle")).toBeDisabled();
    await expect.poll(async () => page.evaluate(() => document.body.dataset.googleVisible)).toBe("false");
    await expect.poll(async () => page.evaluate(() => document.body.dataset.openDataVisible)).toBe("true");
  });
}

test("Google stays off by default and makes no Google requests until the user enables it", async ({ page }) => {
  const mocked = await mockGoogle(page);
  const googleRequests: string[] = [];
  page.on("request", (request) => {
    if (/googleapis\.com|google\.com\/maps/.test(request.url())) googleRequests.push(request.url());
  });
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("location-selector").selectOption("montreal");
  await enableMockKey(page);
  await page.getByTestId("fly-button").click();
  await expect(page.getByTestId("google-toggle")).toBeEnabled();
  await expect(page.getByTestId("google-toggle")).toHaveText("Photorealistic 3D (Google)");
  await page.waitForTimeout(800);
  expect(mocked.roots).toEqual([]);
  expect(googleRequests).toEqual([]);
  expect(await page.evaluate(() => document.body.dataset.googleVisible)).toBe("false");
});

test("hiding and re-enabling the layer reuses one Google session", async ({ page }) => {
  const mocked = await mockGoogle(page);
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("location-selector").selectOption("montreal");
  await enableMockKey(page);
  await page.getByTestId("fly-button").click();
  for (let i = 0; i < 6; i++) {
    await page.getByTestId("google-toggle").click();
    await expect.poll(async () => page.evaluate(() => document.body.dataset.googleVisible)).toBe("true");
    await page.getByTestId("google-toggle").click();
    await expect.poll(async () => page.evaluate(() => document.body.dataset.googleVisible)).toBe("false");
  }
  expect(mocked.roots).toHaveLength(1);
  await expect(page.getByTestId("google-toggle")).toBeEnabled();
  await expect(page.getByTestId("google-toggle")).toHaveText("Photorealistic 3D (Google)");
});

test("an unsupported world does not lock the Google layer", async ({ page }) => {
  const mocked = await mockGoogle(page);
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("location-selector").selectOption("montreal");
  await enableMockKey(page);
  await page.getByTestId("fly-button").click();
  await page.getByTestId("google-toggle").click();
  await expect.poll(async () => page.evaluate(() => document.body.dataset.googleVisible)).toBe("true");
  await page.getByTestId("menu-toggle").click();
  await page.getByTestId("location-selector").selectOption("cabarete");
  await expect(page.getByTestId("google-toggle")).toBeDisabled();
  await page.getByTestId("location-selector").selectOption("montreal");
  await expect(page.getByTestId("google-toggle")).toBeEnabled();
  await page.getByTestId("fly-button").click();
  await page.getByTestId("google-toggle").click();
  await expect.poll(async () => page.evaluate(() => document.body.dataset.googleVisible)).toBe("true");
  expect(mocked.roots).toHaveLength(1);
});

test("guard limits persist across reloads and refuse another root request", async ({ page }) => {
  const mocked = await mockGoogle(page);
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("location-selector").selectOption("montreal");
  await enableMockKey(page);
  await page.getByTestId("fly-button").click();
  await page.getByTestId("google-toggle").click();
  await expect.poll(async () => page.evaluate(() => document.body.dataset.googleVisible)).toBe("true");
  expect(mocked.roots).toHaveLength(1);
  const stored = await page.evaluate(() => localStorage.getItem("aether.google3d.usage.v1"));
  expect(stored).toBeTruthy();
  expect(JSON.parse(stored!).dayCount).toBe(1);

  await page.reload();
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  const afterReload = await page.evaluate(() => JSON.parse(localStorage.getItem("aether.google3d.usage.v1")!));
  expect(afterReload.dayCount).toBe(1);

  await page.evaluate(() => {
    const day = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Los_Angeles",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    localStorage.setItem(
      "aether.google3d.usage.v1",
      JSON.stringify({ version: 1, day, dayCount: 30, month: day.slice(0, 7), monthCount: 30, recent: [] }),
    );
  });
  await page.reload();
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("fly-button").click();
  await page.getByTestId("google-toggle").click();
  await expect(page.getByTestId("map-banner")).toContainText("Daily limit");
  await expect(page.getByTestId("google-toggle")).toBeDisabled();
  expect(mocked.roots).toHaveLength(1);
});
