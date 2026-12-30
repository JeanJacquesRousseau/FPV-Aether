# After preload, menu, and collision changes

Branch `cursor/preload-perf`, merged with `release/slice-1` `4e22282`.

This measurement host has no GPU. WebGL is `ANGLE (Mesa, llvmpipe)`. The before numbers are in `docs/perf/baseline.md`.

## What this pass finished

- The launch screen is a branded loader, then a Start / Options / Controls menu. Aircraft notes sit behind the info link. The build hash and the DJI disclaimer are in the footer and in About.
- Night clocks hold at dawn or dusk. `FLYABLE_SUN_ELEVATION_DEG` stays at −4.
- Time of day goes through `EnvironmentRenderer.setTimeOfDay`, `getTimeOfDay`, and `onTimeOfDayChanged`. Respawn reapplies the session clock.
- Arming before preload is refused with `Loading… press Space when ready`.
- Keyboard menu navigation uses a roving tabindex and a document key handler. `tests/unit/menuKeyboard.test.ts` covers it.
- After the foot-contact merge, a gentle DJI FPV landing at 0.7 m/s entered rest sleep 0.188 s after touchdown. The final attitude error was 0.016°.

## Builds

| Build | index | three |
| --- | --- | --- |
| `npm run build` | 295084 bytes | 635.52 kB |
| `npm run build:cf` | 295112 bytes | 635.52 kB |

Both index chunks are under the 300 kB budget.

## Checks run

- Full Vitest: 144 files, 597 tests, passed after the `4e22282` merge.
- `djifpv`, `contact`, `contact-fleet`, `rest-contact`, and Malecón collision determinism passed.
- Menu and loader Playwright specs are run on one worker.

## Follow-ups

- Slow-slide 4 ms target.
- Warm-load chunk cache and worker.
- Lighthouse numbers.
