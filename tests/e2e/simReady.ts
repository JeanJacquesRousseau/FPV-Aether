import { expect, test, type Page } from "@playwright/test";

/** QA measured 5.9–7.7 s to simReady on a 1-worker machine. 15 s covers that plus headroom. */
export const SIM_READY_TIMEOUT_MS = 15_000;
const SIM_READY_WARN_MS = 5_000;

export async function expectSimReady(page: Page): Promise<void> {
  const started = Date.now();
  await expect
    .poll(async () => page.evaluate(() => document.body.dataset.simReady), { timeout: SIM_READY_TIMEOUT_MS })
    .toBe("true");
  const elapsedMs = Date.now() - started;
  test.info().annotations.push({ type: "simReady", description: `${elapsedMs} ms` });
  if (elapsedMs > SIM_READY_WARN_MS) {
    console.warn(`simReady took ${elapsedMs} ms (warn above ${SIM_READY_WARN_MS} ms)`);
  }
}

/** Wait until the map loader has finished and collision is ready at the current pose. */
export async function expectWorldReady(page: Page): Promise<void> {
  await expect(page.getByTestId("loading-map")).toBeHidden({ timeout: SIM_READY_TIMEOUT_MS });
}

/** Location changes reload the world while simReady can stay true from the previous map. */
export async function expectLocationReady(page: Page, locationId: string): Promise<void> {
  await expectWorldReady(page);
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (window as unknown as { __AETHER_DEBUG__?: { geometryLocationId?: string } }).__AETHER_DEBUG__
              ?.geometryLocationId,
        ),
      { timeout: SIM_READY_TIMEOUT_MS },
    )
    .toBe(locationId);
}
