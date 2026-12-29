import type { SimulationLoop } from "./loop";

/** Physics runs only after Fly. Menu, location select, and loading stay frozen. */
export function shouldAdvanceFlight(flying: boolean): boolean {
  return flying;
}

/** Drop any time accumulated while the menu was open so Fly starts at t = 0. */
export function beginFlight(loop: SimulationLoop): void {
  loop.syncFromModel();
}
