import { test, expect, type Page } from "@playwright/test";
import { writeFileSync } from "node:fs";
const out: Record<string, unknown> = {};
test.afterAll(() => writeFileSync("/tmp/pr5qa/qa-e2e-results.json", JSON.stringify(out, null, 2)));

async function mockPad(page: Page) {
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)", index: 0, connected: true, mapping: "standard", timestamp: 1, axes: [0, 1, 0, 0], buttons };
    (window as any).__mockPad = pad; (window as any).__padConnected = true;
    navigator.getGamepads = () => ((window as any).__padConnected ? [pad as unknown as Gamepad] : []);
  });
}
const press = (page: Page, i: number, down: boolean) => page.evaluate(([i, down]) => { const p = (window as any).__mockPad; p.buttons[i].pressed = down; p.buttons[i].value = down ? 1 : 0; p.timestamp++; }, [i, down] as const);
const tap = async (page: Page, i: number) => { await press(page, i, true); await page.waitForTimeout(150); await press(page, i, false); await page.waitForTimeout(150); };
const axes = (page: Page, a: number[]) => page.evaluate((a) => { const p = (window as any).__mockPad; p.axes = a; p.timestamp++; }, a);
const dbg = (page: Page) => page.evaluate(() => JSON.parse(JSON.stringify((window as any).__AETHER_DEBUG__ ?? null)));
const errors: string[] = [];
async function start(page: Page) {
  page.on("pageerror", (e) => errors.push(String(e.stack ?? e).slice(0, 600)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto("/?dev=1&skipMenu=1");
  await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
}

test("ENV-26 / ENV-U02 / ENV-U06: pause while armed keeps arm state and env time", async ({ page }) => {
  await mockPad(page); await start(page);
  await page.getByTestId("fly-button").click(); await expect(page.getByTestId("flight-bar")).toBeVisible();
  await page.waitForTimeout(500);
  await axes(page, [0, 1, 0, 0]); await tap(page, 0); await page.waitForTimeout(400);
  const armedBefore = await dbg(page);
  await press(page, 9, true); await expect(page.getByTestId("weather-panel")).toBeVisible(); await press(page, 9, false);
  const p0 = await dbg(page);
  await axes(page, [0, 0.5, 0.8, -0.8]); await page.waitForTimeout(1500); await axes(page, [0, 1, 0, 0]); await page.waitForTimeout(2000);
  const p1 = await dbg(page);
  const panelText = await page.getByTestId("weather-panel").innerText();
  await tap(page, 1);
  await expect(page.getByTestId("weather-panel")).toBeHidden({ timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(500);
  const after = await dbg(page);
  out["ENV-26"] = { armedBefore: armedBefore?.armed, failsafeBefore: armedBefore?.failsafe, pausedOpen: p0?.paused, timeAtOpen: p0?.timeS, timeAfter3_5sOpen: p1?.timeS, armedWhilePaused: p1?.armed, failsafeWhilePaused: p1?.failsafe,
    panelClosedByCircle: !(await page.getByTestId("weather-panel").isVisible()), armedAfter: after?.armed, failsafeAfter: after?.failsafe, pausedAfter: after?.paused, timeAfterResume: after?.timeS, panelExcerpt: panelText.slice(0, 200) };
  // Control: real disconnect during active flight
  await page.evaluate(() => { (window as any).__padConnected = false; const ev: any = new Event("gamepaddisconnected"); ev.gamepad = (window as any).__mockPad; window.dispatchEvent(ev); });
  await page.waitForTimeout(2000);
  const disc = await dbg(page);
  out["ENV-26-disconnect-control"] = { failsafe: disc?.failsafe, armed: disc?.armed };
  expect(p0?.paused).toBe(true);
  expect(p1?.timeS).toBe(p0?.timeS);
  expect(p1?.failsafe).toBe(false);
  expect(p1?.armed).toBe(armedBefore?.armed);
});

test("ENV-U03: preview then cancel restores weather and time", async ({ page }) => {
  await mockPad(page); await start(page);
  await page.getByTestId("fly-button").click(); await page.waitForTimeout(800);
  const before = await dbg(page);
  await page.getByTestId("weather-toggle-flight").click(); await expect(page.getByTestId("weather-panel")).toBeVisible();
  const t0 = (await dbg(page))?.timeS;
  await page.getByTestId("weather-preset-snow").click(); await page.waitForTimeout(500);
  const during = await dbg(page);
  await page.getByTestId("weather-cancel").click(); await expect(page.getByTestId("weather-panel")).toBeHidden();
  await page.waitForTimeout(100);
  const after = await dbg(page);
  out["ENV-U03"] = { presetBefore: before?.presetId, presetDuringPreview: during?.presetId, timeAtOpen: t0, timeDuringPreview: during?.timeS, presetAfterCancel: after?.presetId, weatherPresetIdAfter: after?.weatherPresetId };
  expect(after?.presetId).toBe(before?.presetId); expect(during?.timeS).toBe(t0);
});

test("ENV-U04: DS4 disconnect while previewing", async ({ page }) => {
  await mockPad(page); await start(page);
  await page.getByTestId("fly-button").click(); await page.waitForTimeout(800);
  const before = await dbg(page);
  await press(page, 9, true); await expect(page.getByTestId("weather-panel")).toBeVisible(); await press(page, 9, false);
  await page.getByTestId("weather-preset-rain").click(); await page.waitForTimeout(300);
  await page.evaluate(() => { (window as any).__padConnected = false; const ev: any = new Event("gamepaddisconnected"); ev.gamepad = (window as any).__mockPad; window.dispatchEvent(ev); });
  await page.waitForTimeout(1000);
  const summaryAfterDisc = await page.getByTestId("weather-summary").innerText().catch(() => "(none)"); const d1 = await dbg(page); const panelVisible = await page.getByTestId("weather-panel").isVisible();
  await page.evaluate(() => { (window as any).__padConnected = true; const ev: any = new Event("gamepadconnected"); ev.gamepad = (window as any).__mockPad; window.dispatchEvent(ev); });
  await page.waitForTimeout(1500);
  const d2 = await dbg(page);
  out["ENV-U04"] = { presetBefore: before?.presetId, afterDisconnect: { paused: d1?.paused, presetId: d1?.presetId, panelVisible, summaryAfterDisc }, errors: errors.slice(), afterReconnect: { paused: d2?.paused, timeAdvanced: d2?.timeS !== d1?.timeS, presetId: d2?.presetId } };
  expect(d1?.paused).toBe(true); expect(d1?.presetId).toBe(before?.presetId); expect(d2?.paused).toBe(true);
});

test("ENV-V04: weather persists across reload; corrupt data loads default", async ({ page }) => {
  await mockPad(page); await start(page);
  await page.getByTestId("weather-toggle").click(); await expect(page.getByTestId("weather-panel")).toBeVisible();
  await page.getByTestId("weather-preset-rain").click(); await page.getByTestId("weather-quality").selectOption("low");
  await page.getByTestId("weather-apply").click();
  const saved = await page.evaluate(() => localStorage.getItem("aether-fpv-weather-v1"));
  await page.reload(); await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.waitForTimeout(500);
  const r = await dbg(page);
  await page.evaluate(() => localStorage.setItem("aether-fpv-weather-v1", "{corrupt"));
  await page.reload(); await expect.poll(async () => page.evaluate(() => document.body.dataset.simReady)).toBe("true");
  await page.getByTestId("fly-button").click(); await page.waitForTimeout(800);
  const c = await dbg(page);
  out["ENV-V04"] = { savedExcerpt: (saved ?? "").slice(0, 300), afterReload: { presetId: r?.weatherPresetId, quality: r?.quality, seed: r?.seed }, afterCorrupt: { presetId: c?.weatherPresetId, quality: c?.quality, flightBarVisible: await page.getByTestId("flight-bar").isVisible() } };
  expect(r?.weatherPresetId).toBe("rain"); expect(r?.quality).toBe("low"); expect(c?.weatherPresetId).toBeTruthy();
});

test("ENV-28: map fallback keeps selected weather", async ({ page }) => {
  await mockPad(page);
  await page.route(/\/maps\/cabarete\//, (r) => r.abort());
  await page.addInitScript(() => {
    if (sessionStorage.getItem("qa-seeded")) return; sessionStorage.setItem("qa-seeded", "1");
    localStorage.setItem("aether-fpv-weather-v1", JSON.stringify({ version: 1, quality: "medium", adaptiveResolution: false, lensEffects: true, byLocation: { cabarete: { source: "preset", presetId: "cabarete-shower", localDate: "2026-07-15", localHour: 15, timeScale: 0, seed: 5, batteryStart: "prewarmed" } } }));
  });
  await start(page);
  await page.getByTestId("location-selector").selectOption("cabarete"); await page.waitForTimeout(300);
  await page.getByTestId("fly-button").click(); await page.waitForTimeout(5000);
  const d = await dbg(page); const banner = await page.getByTestId("map-banner").innerText().catch(() => "");
  out["ENV-28"] = { geometryLocationId: d?.geometryLocationId, presetId: d?.presetId, weatherPresetId: d?.weatherPresetId, bannerVisible: await page.getByTestId("map-banner").isVisible(), banner: banner.slice(0, 200), errors: errors.slice(-5) };
  expect(d?.presetId).toBe("cabarete-shower");
});

test("ENV-U02b: Circle cancel with sticks centred, and Esc", async ({ page }) => {
  await mockPad(page); await start(page);
  await page.getByTestId("fly-button").click(); await page.waitForTimeout(800);
  await axes(page, [0, 0, 0, 0]);
  await press(page, 9, true); await expect(page.getByTestId("weather-panel")).toBeVisible(); await press(page, 9, false); await page.waitForTimeout(300);
  await tap(page, 1); await page.waitForTimeout(500);
  const circleCentred = !(await page.getByTestId("weather-panel").isVisible());
  if (!circleCentred) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
  const escClosed = !(await page.getByTestId("weather-panel").isVisible());
  // stick held down (as when holding low throttle on a non-centring setup)
  await press(page, 9, true); await page.waitForTimeout(200); await press(page, 9, false); await page.waitForTimeout(300);
  const reopened = await page.getByTestId("weather-panel").isVisible();
  await axes(page, [0, 1, 0, 0]); await page.waitForTimeout(300); await tap(page, 1); await page.waitForTimeout(500);
  const circleWithStickHeld = !(await page.getByTestId("weather-panel").isVisible());
  await axes(page, [0, 0, 0, 0]); await page.waitForTimeout(300); await tap(page, 1); await page.waitForTimeout(500);
  const circleAfterRelease = !(await page.getByTestId("weather-panel").isVisible());
  out["ENV-U02b"] = { circleCentred, escClosed, reopened, circleWithStickHeld, circleAfterRelease, errors: errors.slice() };
});

test("ENV-U04b: armed DS4 disconnect while previewing", async ({ page }) => {
  await mockPad(page); await start(page);
  await page.getByTestId("fly-button").click(); await page.waitForTimeout(800);
  await axes(page, [0, 1, 0, 0]); await tap(page, 0); await page.waitForTimeout(400); await axes(page, [0, 0, 0, 0]);
  const armed0 = await dbg(page);
  await press(page, 9, true); await expect(page.getByTestId("weather-panel")).toBeVisible(); await press(page, 9, false);
  await page.getByTestId("weather-preset-rain").click(); await page.waitForTimeout(300);
  const t0 = (await dbg(page))?.timeS;
  await page.evaluate(() => { (window as any).__padConnected = false; const ev: any = new Event("gamepaddisconnected"); ev.gamepad = (window as any).__mockPad; window.dispatchEvent(ev); });
  await page.waitForTimeout(1500);
  const d1 = await dbg(page); const panel1 = await page.getByTestId("weather-panel").isVisible();
  await page.evaluate(() => { (window as any).__padConnected = true; const ev: any = new Event("gamepadconnected"); ev.gamepad = (window as any).__mockPad; window.dispatchEvent(ev); });
  await page.waitForTimeout(1500);
  const d2 = await dbg(page);
  out["ENV-U04b"] = { armedBefore: armed0?.armed, timeAtPreview: t0, afterDisconnect: { panelVisible: panel1, paused: d1?.paused, timeS: d1?.timeS, armed: d1?.armed, failsafe: d1?.failsafe, presetId: d1?.presetId }, afterReconnect: { paused: d2?.paused, timeS: d2?.timeS, armed: d2?.armed, failsafe: d2?.failsafe } };
});
