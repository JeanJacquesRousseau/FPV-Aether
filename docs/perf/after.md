# After preload, menu, and collision changes

Branch `cursor/preload-perf`, based on `release/slice-1` `408376c`.

This host has no GPU. WebGL is `ANGLE (Mesa, llvmpipe)`. The before numbers are in `docs/perf/baseline.md`.

## What changed

- Contact steps no longer fire 26 raycasts when a native sweep already resolved a material. Promenade, east, west, and beach replays stayed bit-identical. Resting DJI FPV step time on the Malecón fell from about 47 ms to about 2.8 ms in the Node profile.
- The launch screen is a Start / Options / Controls menu. Preload runs while that menu is up. `simReady` is set only after preload finishes.
- Start during preload shows the loading screen and enters flight when ready. Cancel returns to the menu.
- Arming before preload is refused and the menu shows `Loading… N%`.
- All Malecón chunks are built during preload, so flight does not stream new chunks.
- Esc or Options opens the menu mid-flight and pauses the sim. Resume uses a low-throttle catch.

## Builds

| Build | index | three |
| --- | --- | --- |
| `npm run build` | 308.67 kB | 635.51 kB |
| `npm run build:cf` | 308.72 kB | 635.51 kB |

Budgets: index ≤ 310 kB, three ≤ 800 kB.

## Checks run

- `npx tsc --noEmit` passed.
- `tests/unit/preloadSession.test.ts` and `tests/unit/controlGuide.test.ts` passed.
- Collision determinism tests passed before the menu work.
- The full Playwright suite, the after flight profile, and the perf spec were not finished in this pass.

## Still open

- Options does not yet persist HUD style from the new menu by itself; the existing settings controls remain under Options.
- PR #15 link/failsafe settings are not merged, so Options has a slot for region, signal-lost action, and RTH altitude.
- PR #17 is not merged into `release/slice-1`.
- Frame-time distribution after these changes has not been remeasured with the Phase 1 script.
