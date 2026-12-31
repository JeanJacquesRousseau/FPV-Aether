import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { expectSimReady } from "../simReady";
async function mockPad(page: Page) {
  await page.addInitScript(() => {
    const buttons = Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 }));
    const pad = { id: "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)", index: 0, connected: true, mapping: "standard", timestamp: 1, axes: [0, 0, 0, 0], buttons };
    (window as any).__mockPad = pad; navigator.getGamepads = () => [pad as unknown as Gamepad];
  });
}
const press = (page: Page, i: number, down: boolean) => page.evaluate(([i, down]) => { const p = (window as any).__mockPad; p.buttons[i].pressed = down; p.buttons[i].value = down ? 1 : 0; p.timestamp++; }, [i, down] as const);
const vis = (page: Page) => page.getByTestId("weather-panel").isVisible();
test("debug menu buttons", async ({ page }) => {
  const o: any = {};
  await mockPad(page); await page.goto("/?dev=1&skipMenu=1");
  await expectSimReady(page);
  await page.getByTestId("fly-button").click(); await page.waitForTimeout(800);
  const open = async () => { if (!(await vis(page))) { await press(page, 9, true); await page.waitForTimeout(200); await press(page, 9, false); await page.waitForTimeout(300); } return vis(page); };
  o.open1 = await open();
  const seen: boolean[] = []; await press(page, 1, true); for (let k = 0; k < 20; k++) { seen.push(await vis(page)); await page.waitForTimeout(50); } await press(page, 1, false); for (let k = 0; k < 10; k++) { seen.push(await vis(page)); await page.waitForTimeout(50); }
  o.circleVisibilityTrace = seen.map((v) => (v ? 1 : 0)).join("");
  await press(page, 9, true); await page.waitForTimeout(200); await press(page, 9, false); await page.waitForTimeout(300);
  o.optionsAgainClosed = !(await vis(page));
  o.rafTicks = await page.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 500) requestAnimationFrame(f); else res(n); }; requestAnimationFrame(f); }));
  await press(page, 1, true); await page.waitForTimeout(500); await press(page, 1, false); await page.waitForTimeout(400);
  o.circleHold500Closed = !(await vis(page));
  o.open2 = await open();
  await page.keyboard.down("Escape"); await page.waitForTimeout(200); await page.keyboard.up("Escape"); await page.waitForTimeout(400);
  o.escHold200Closed = !(await vis(page));
  o.open3 = await open();
  await page.getByTestId("weather-cancel").click(); await page.waitForTimeout(300);
  o.mouseCancelClosed = !(await vis(page));
  o.open4 = await open();
  // keyboard P toggles? navigate with D-pad down several times, then Cross
  for (let k = 0; k < 7; k++) { await press(page, 13, true); await page.waitForTimeout(120); await press(page, 13, false); await page.waitForTimeout(120); }
  o.focused = await page.evaluate(() => document.activeElement?.textContent ?? document.activeElement?.tagName);
  o.focusClass = await page.evaluate(() => Array.from(document.querySelectorAll("#weather-panel .focused, #weather-panel [data-focused='true']")).map((e) => e.textContent).join("|"));
  await press(page, 0, true); await page.waitForTimeout(200); await press(page, 0, false); await page.waitForTimeout(400);
  o.afterCross = { visible: await vis(page), summary: await page.getByTestId("weather-summary").innerText().catch(() => "") };
  o.debug = await page.evaluate(() => (window as any).__AETHER_DEBUG__);
  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/qa-pr5-menu-debug.json", JSON.stringify(o, null, 2));
});
