import { expect, test } from "@playwright/test";
import { expectSimReady } from "./simReady";
const EVID = "/workspace/fpv-sim/qa-reports/PR-3-evidence";
for (const loc of ["cabarete", "puerto-plata", "montreal", "mtl-olympic-stadium"]) {
  test("QA-PR3 visual+spawn " + loc, async ({ page }) => {
    // Puerto Plata screenshots alone take about 20 s on this runner, past the default 30 s test budget.
    test.setTimeout(90_000);
    const googleReqs: string[] = [];
    const errors: string[] = [];
    page.on("request", (r) => { if (/googleapis|google\.com|gstatic|cesium/i.test(r.url())) googleReqs.push(r.url()); });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/?dev=1");
    await expectSimReady(page);
    await page.getByTestId("location-selector").selectOption(loc);
    await page.waitForTimeout(4000);
    const banner = await page.getByTestId("map-banner").isVisible() ? await page.getByTestId("map-banner").innerText() : null;
    await page.getByTestId("fly-button").click();
    await page.waitForTimeout(1500);
    const osd = await page.getByTestId("osd").innerText().catch(() => "");
    const dbg = await page.locator("#debug-overlay, [data-testid=debug-overlay]").first().innerText().catch(() => "");
    await page.screenshot({ path: EVID + "/" + loc + "-flight.png" });
    // pixel sample: fraction of lower-half pixels equal to sky colour 0x8eb7d8
    const sky = await page.getByTestId("sim-canvas").evaluate((el) => {
      const c = el as HTMLCanvasElement; const t = document.createElement("canvas"); t.width = c.width; t.height = c.height;
      const ctx = t.getContext("2d")!; ctx.drawImage(c, 0, 0); const d = ctx.getImageData(0, Math.floor(c.height * 0.6), c.width, Math.floor(c.height * 0.4)).data;
      let s = 0, n = 0; for (let i = 0; i < d.length; i += 16) { n++; if (Math.abs(d[i] - 0x8e) < 12 && Math.abs(d[i + 1] - 0xb7) < 12 && Math.abs(d[i + 2] - 0xd8) < 12) s++; } return s / n; });
    console.log("QA3 " + JSON.stringify({ loc, banner, osd, dbg, skyFractionLowerScreen: sky, googleReqs: googleReqs.length, errors }));
  });
}
