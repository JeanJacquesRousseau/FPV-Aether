# After preload, menu, and collision changes

Branch `cursor/preload-perf`, based on `release/slice-1` `9cddc9a`.

This measurement host has no GPU. WebGL is `ANGLE (Mesa, llvmpipe)`. The before numbers are in `docs/perf/baseline.md`.

Budget reference machine: Ryzen 7 5825U laptop, integrated Radeon Vega 8 with shared memory (about 496 MB dedicated), 32 GB RAM, Chrome on Windows. The WebGL renderer string looks like `ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 …)`. The target is a steady 60 fps on the Medium tier on that laptop. Preload uploads textures one at a time and warms up into a 96×54 target so that shared-memory GPU does not take a large transient allocation.

## What changed

- Contact steps no longer fire 26 raycasts when a native sweep already resolved a material. An unknown sweep material still falls back to those raycasts, so the native-sweep suite stays intact.
- An upright idle craft sleeps after 40 settled steps. Sleep holds the pose and skips contact sweeps until throttle, stick input, tilt, or lost contact wakes it. Two Malecón replays of the same build stay bit-identical. The resting trace is no longer the same as the pre-sleep solver, because the spring is not integrated while the craft is held.
- Sliding still runs the contact solver. After caching sweep triangle candidates and raycasting only meshes whose bounds meet the ray, a slow promenade slide measured 0.174 ms per step, 2.95 ms across 17 steps.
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
| Sliding on the promenade | 0.174 ms | 2.95 ms | Armed, low throttle, pitch stick. Contact sweeps about 0.12 ms of the step |
| In the air | 0.103 ms | 1.76 ms | About 1 m above the spawn, not touching |

Browser on-ground idle, llvmpipe, 1280×720, craft still at `H 0.0m` and motors locked because the throttle hold did not advance a takeoff while frames were multi-second:

| Build | Ground frame p50 | Ground frame max |
| --- | --- | --- |
| `release/slice-1` | 14.5 s | 17.6 s |
| This branch, after the contact changes | 10.3 s | 14.2 s |

Those browser frames are still dominated by software raster and the 0.25 s step clamp. The Node numbers are the physics cost.

Warm load in Chromium on this llvmpipe host, second navigation in the same browser context, before the chunk cache: 111 s to `simReady`, 16.2 kB transferred. Marks: world load 13.4 s, all chunks 26.0 s, shader compile 18.1 s. Chunk building and shader compile are both per-load CPU on this software renderer. After caching built chunk geometry in IndexedDB, keyed by source SHA, location, and chunk id: warm `simReady` 103 s, cache hits 72, all-chunks 5.1 s, shader compile 19.7 s. The cache removes most of the chunk rebuild. Shader compile stays about 20 s here. A laptop GPU should spend less time in both.

`origin/cursor/physics-f13-7-live-3` was not on the remote when this was written, so the foot-contact branch was not merged. Rest sleep keys off contact reports and body speed, not a fixed sphere count.

## Builds

| Build | index | three |
| --- | --- | --- |
| `npm run build` | 297.24 kB | 635.51 kB |
| `npm run build:cf` | 297.27 kB | 635.51 kB |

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
