# Baseline performance — release/slice-1 `121bdd5`

Measured before any preload, menu, or collision changes. Production build (`npm run build`) served with `vite preview` at `http://127.0.0.1:4173/`.

## Machine

| Item | Value |
| --- | --- |
| Browser | Playwright Chromium, headless |
| GPU | None. No `/dev/dri`. WebGL reports `ANGLE (Mesa, llvmpipe (LLVM 20.1.2 256 bits), OpenGL 4.5)` |
| Note | Software rasterizer. Absolute frame times are worse than a real GPU. Relative costs and CPU work are the useful signal. |
| Viewport | 1920×1080, `devicePixelRatio` 1, canvas 1920×1080 |
| Trace | CDP `Tracing.start` with `devtools.timeline`, `v8.gc`, `gpu`, `disabled-by-default-devtools.timeline.frame` |

Chrome names the frame category `disabled-by-default-devtools.timeline.frame`.

## Scenario

Load, wait for the menu, confirm the default spawn (`pp-malecon-promenade`), Fly, arm, take off, fly a 30 s promenade route with yaw and roll, switch HUD DJI → analog → DJI, toggle chase cam, yaw toward the sea, then toward the city.

The analog chunk loaded (`assets/analog-*.js`). No Malecón map or texture fetch occurred after arming.

## Time to ready

`document.body.dataset.simReady` is set on the first completed animation frame after the world load returns. First frame is the first `requestAnimationFrame` after navigation.

| Metric | Local production, traced flight | Live `https://aether-fpv.apps.grok.bot` |
| --- | --- | --- |
| First frame | 256 ms | 570 ms |
| Time to simReady | 30.2 s | 50.9 s |
| Live build SHA | — | `3963f9c` (`/version.json`), older than `121bdd5` |

The traced flight holds the main thread with CDP tracing, so those simReady times are slower than an untraced cold load.

### Cold simReady, 5 loads per spawn

Untraced Playwright Chromium, fresh browser context each load, 1920×1080, software GL. Time is `performance.now()` when `simReady` becomes true.

| Spawn | Samples (ms) | Median | Max |
| --- | --- | --- | --- |
| Promenade | 70445, 57609, 70840, 44717, 58180 | 58.2 s | 70.8 s |
| East | 35225, 34917, 36461, 50513, 34316 | 35.2 s | 50.5 s |
| West | 71193, 56297, 44815, 43519, 43767 | 44.8 s | 71.2 s |

QA on the same release, software GPU, reported medians of 7.44 s / 7.00 s / 7.75 s and maxima of 8.26 s / 7.76 s / 7.91 s. This host is several times slower on the same cold-load definition. The gap is recorded here; later comparisons use the numbers measured on this machine.

First contentful paint on those cold loads was 0.3–1.1 s. The long wait is world decode, mesh build, texture upload, and first shader compile, not HTML.

## Frame times

Intervals between animation frames, from a page `requestAnimationFrame` hook. The flight window is takeoff through the sea/city look.

### Local production, traced scripted flight

| Window | Frames | p50 | p95 | p99 | Max | >16.7 ms | >33 ms | >50 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Whole session | 84 | 33.3 ms | 14166 ms | 20633 ms | 20633 ms | 61 | 47 | 35 |
| Flight window | 16 | 6733 ms | 20633 ms | 20633 ms | 20633 ms | 16 | 16 | 16 |

CDP `FireAnimationFrame`: 155 callbacks. Duration p50 0.10 ms, p95 1573 ms, p99 19442 ms, max 20517 ms. 19 callbacks lasted over 33 ms.

Long tasks: 33, longest 20638 ms.

### Live site, same scenario

| Window | Frames | p50 | p95 | p99 | Max | >16.7 ms | >33 ms | >50 ms |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Whole session | 206 | 16.7 ms | 6266 ms | 16016 ms | 30815 ms | 88 | 49 | 39 |
| Flight window | 18 | 5616 ms | 23882 ms | 23882 ms | 23882 ms | 18 | 18 | 18 |

Long tasks: 34, longest 29168 ms. Same shape as the local build: multi-second stalls on load, during the route, on the HUD switch, and when looking out to sea. Shader compiles and one `texStorage2D` still happen after arming.

## Hitces over 33 ms and their causes

Local traced run. Causes come from overlapping CDP events and from WebGL wrappers (`compileShader`, `linkProgram`, `texImage2D`, `texStorage2D`). The minified flight callback is `ut` in `assets/index-*.js`, which is the `tick` loop in `src/app.ts`.

| When | Duration | Cause |
| --- | --- | --- |
| Menu, ~10 s | 19.4 s | Shader/program compile. `WebGLRenderingContextBase::getProgramInfoLog` blocked 2.7 s and 0.9 s while the first materials drew. JS `ut` 6.3 s. Minor GC ~0.5 s. Map fetches themselves were tens of milliseconds (`terrain.bin` 40 ms). |
| Menu, simReady | 6.3 s | Same first-draw program link. `getProgramInfoLog` 3.6 s. |
| After spawn select | 1.1 s | Major GC 0.93 s inside `ut`. |
| Flight, just after takeoff | 20.5 s | JS `ut` 20.5 s, shader link 0.33 s, GC ~2.9 s. `compileShader` ×2 during flight. Chunk meshes are built from `GeodataWorld.ensureChunksAround` on a microtask while flying (`src/world/geodataWorld.ts`). |
| Flight | 14.5 s, 12.0 s, 7.8 s | JS `ut`. No new shader wait. Software raster of newly visible Malecón geometry (`RasterDecoderImpl::DoEndRasterCHROMIUM` up to 3.8 s in the earlier trace). GC 0.4–1.1 s. |
| HUD analog | 1.1–1.3 s | JS `ut` plus lazy `analog` chunk and canvas draw. |
| Look to sea | 9.5 s | Shader compile on first draw of materials that were not in the spawn view. `getProgramInfoLog` 5.4 s and 3.5 s. `compileShader` ×2. |
| Look, later | 1.6 s | JS `ut`. `texStorage2D` once. `compileShader` ×2 more. |

WebGL counts for the local run: 46 `compileShader`, 23 `linkProgram`, 8 `texImage2D`, 9 `texStorage2D`. After arming: 6 compiles, 3 links, 1 `texStorage2D`.

Top assets on the critical path: `terrain.bin` (2.1 MB), `terrain-backdrop.bin`, `water-depth.bin`, `surface-material.bin`, six Malecón webp textures, `maleconArt` chunk, `buildDjiFpv` chunk. `surfaces.json` is not in the manifest and was not fetched. `beige_wall_001.webp` is on disk and unbound.

GC: thousands of minor collections. Minor GC total about 7.9 s. Nine major collections, about 1.6 s. The physics loop clones rigid-body state every 1 ms step (`cloneState` in `src/sim/loop.ts`) and the contact solver allocates per sphere.

## On-ground idle

A later pass on this same host measured `release/slice-1` `408376c` with the craft left on the promenade, motors locked, altitude `H 0.0m`. Over 20 s the page produced 2 animation frames. Frame p50 was 14.5 s and the max was 17.6 s. The craft did not take off during the throttle hold, because each frame was longer than the hold. Node resting contact on that build was 62.4 ms per 1 ms step.

## Collision physics (F20-2)

Headless Node profile of the Malecón world at the promenade spawn, DJI FPV, 1 kHz steps, craft resting then armed at low throttle. 200 steps took 9396 ms: **47.0 ms per 1 ms step**, about 21 steps per second.

| Call | Count in 200 steps | Per step | Time |
| --- | --- | --- | --- |
| `queryCollision` | 25914 | 130 | 8719 ms (93% of the step loop) |
| `sweepCollision` | 3601 | 18 | 1736 ms |
| `getSurfaceMaterial` | 0 | 0 | unused by the contact path |
| `getGroundDown` | 0 | 0 | unused in this burst |

Isolated costs on the same world:

| Lookup | Cost |
| --- | --- |
| `heroMaterialAt` (point-in-ring on beach, road, promenade, sidewalk) | 13 µs |
| `getSurfaceMaterial` (5 m raster `surface-material.bin`) | 1 µs |
| `materialAtPoint` over `surfaces.json` (1880 ways, 9908 segments) | 477 µs |
| `queryCollision` downward | 427 µs |
| `sweepCollision` short ground sweep | 166 µs |

Why 130 raycasts per step: `SweepCollisionHit` has no `surface`. `RaycastCollisionAdapter.querySphere` treats a missing surface as unusable and falls back to `querySphereByRaycast`, which casts **26** directions (`collision-adapter.ts` `DIRS`). About five contact spheres stay in that fallback while the craft sits on the promenade. Each `queryCollision` then runs `decorateHit`, which calls `heroMaterialAt` and `isWaterAt`. `raycastNedLocal` also calls `updateMatrixWorld(true)` and walks every collision material on every ray.

`materialAtPoint` is not on the Puerto Plata flight path today, because the manifest has no `surfacesUrl`. It would be hot on a map that loads `surfaces.json`.

The 5 m raster does **not** match `heroMaterialAt`. On a 20×20 sample around the spawn, 380 points agreed and 20 differed (raster `concrete`, hero `grass`). A cache or table used for the fix has to reproduce `heroMaterialAt` / `decorateHit`, not the raster, or determinism tests will fail.

Broadphase/narrowphase: structure sweeps go through `three-mesh-bvh` `shapecast` in `sweepNedLocal`, which allocates vectors and samples each candidate triangle. Ground sweeps sample the heightfield. Those cost ~0.17 ms per sweep, 18 sweeps per step, about 3 ms. The 26-direction ray fallback is the larger share.

## What the later phases have to remove

- Shader compile and texture upload after arming, including the sea/city look and the analog HUD.
- Mid-flight chunk builds from `ensureChunksAround`.
- First-draw `getProgramInfoLog` stalls during load.
- Contact steps that spend ~47 ms in repeated `queryCollision` because native sweeps omit `surface`.
- Per-step allocations in the physics accumulator and contact solver.
