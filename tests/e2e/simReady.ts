import { expect, type Page } from "@playwright/test";

/** QA measured 5.9–7.7 s to simReady on a 1-worker machine. 15 s covers that plus headroom. */
export const SIM_READY_TIMEOUT_MS = 15_000;

export async function expectSimReady(page: Page): Promise<void> {
  await expect
    .poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: SIM_READY_TIMEOUT_MS })
    .toBe("true");
}
