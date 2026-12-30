# After preload, menu, and collision changes

Branch `cursor/preload-perf`, based on `release/slice-1` `408376c`.

This host has no GPU. WebGL is `ANGLE (Mesa, llvmpipe)`. The before numbers are in `docs/perf/baseline.md`.

## What changed

- Contact steps no longer fire 26 raycasts when a native sweep already resolved a material. An unknown sweep material still falls back to those raycasts, so the native-sweep suite stays intact.
- An upright idle craft sleeps after 40 settled steps. Sleep holds the pose and skips contact sweeps until throttle, stick input, tilt, or lost contact wakes it. Two Malecón replays of the same build stay bit-identical. The resting trace is no longer the same as the pre-sleep solver, because the spring is not integrated while the craft is held.
- Sliding still runs the contact solver. A slow promenade slide measured about 1.5 ms per step, about 26 ms across 17 steps, so sliding does not yet meet the 4 ms per frame physics budget.
- The launch screen is a Start / Options / Controls menu. Preload runs while that menu is up. `simReady` is set only after preload finishes.
- Start during preload shows the loading screen and enters flight when ready. Cancel returns to the menu.
- Arming before preload is refused and the menu shows `Loading… N%`.
- All Malecón chunks are built during preload, so flight does not stream new chunks.
- Esc or Options opens the menu mid-flight and pauses the sim. Resume uses a low-throttle catch.

## Physics on the ground and in the air

Node, DJI FPV, promenade spawn, all Malecón chunks loaded. A 60 Hz frame is counted as 17 fixed steps. This host is software-rendered and loaded, so these are relative CPU costs.

| Case | Median step | 17-step frame | Notes |
| --- | --- | --- | --- |
| Before, resting contact | 62.4 ms | about 1060 ms | `release/slice-1` `408376c`, 130 `queryCollision` calls per step |
| After material fix only | 8.9 ms | about 151 ms | 1 query per step, still sweeping every contact sphere |
| After rest sleep | 0.024 ms | 0.41 ms | Idle, disarmed, on the promenade. Budget test default is 0.2 ms per step |
| Sliding on the promenade | 1.54 ms | 26.3 ms | Armed, low throttle, pitch stick. Contact sweeps about 0.52 ms of the step |
| In the air | 0.76 ms | 12.9 ms | About 1 m above the spawn, not touching |

Browser on-ground idle, llvmpipe, 1280×720, craft still at `H 0.0m` and motors locked because the throttle hold did not advance a takeoff while frames were multi-second:

| Build | Ground frame p50 | Ground frame max |
| --- | --- | --- |
| `release/slice-1` | 14.5 s | 17.6 s |
| This branch, after the contact changes | 10.3 s | 14.2 s |

Those browser frames are still dominated by software raster and the 0.25 s step clamp. The Node numbers are the physics cost.

Warm load on this branch, second navigation in the same browser context: 129 s to `simReady`, 15.9 kB transferred. Cold was 168 s and 7.3 MB. Warm marks: terrain decode path 1.7 s cumulative, spawn chunks 10.1 s, all chunks 35.0 s, shader compile 21.1 s. A Node rebuild of every chunk took 61 s, of which BVH build was 5.5 s. Terrain `.bin` decode was 25 ms. Caching the decoded heightfield would not remove the warm wait. A BVH worker would move about 5 s off the main thread and leave the chunk mesh build in place. No decoded-data cache was added.

`origin/cursor/physics-f13-7-live-3` was not on the remote when this was written, so the foot-contact branch was not merged. Rest sleep keys off contact reports and body speed, not a fixed sphere count.

## Builds

| Build | index | three |
| --- | --- | --- |
| `npm run build` | 297.62 kB | 635.51 kB |
| `npm run build:cf` | 297.65 kB | 635.51 kB |

The menu, settings panel, and preload module are separate chunks. Budgets: index ≤ 310 kB, with a 300 kB target, and three ≤ 800 kB.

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
