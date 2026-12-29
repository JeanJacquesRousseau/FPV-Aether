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
  await page.goto("/?dev=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("location-selector").selectOption("montreal");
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
  await page.goto("/?dev=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("location-selector").selectOption("montreal");
  await enableMockKey(page);
  await page.getByTestId("fly-button").click();
  await page.getByTestId("google-toggle").click();
  const logo = page.locator("[data-testid=attribution] img");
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
  await page.goto("/?dev=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("location-selector").selectOption("montreal");
  await enableMockKey(page);
  await page.getByTestId("fly-button").click();
  await page.getByTestId("google-toggle").click();
  await expect.poll(async () => page.evaluate(() => document.body.dataset.googleVisible)).toBe("true");
  await expect(page.locator("[data-testid=attribution] img")).toBeVisible();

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
    await page.goto("/?dev=1");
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
    await page.goto("/?dev=1");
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
