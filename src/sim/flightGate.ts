import type { SimulationLoop } from "./loop";

/** Physics runs only after Fly, and only once the current world and nearby collision are ready. */
export function shouldAdvanceFlight(flying: boolean, worldReady = true): boolean {
  return flying && worldReady;
}

/** Drop any time accumulated while the menu was open so Fly starts at t = 0. */
export function beginFlight(loop: SimulationLoop): void {
  loop.syncFromModel();
}
