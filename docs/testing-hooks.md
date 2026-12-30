# Link and failsafe test hooks

Hooks are active only when the page is opened with `?test=1`. Without that flag, `window.__aetherTest` may still exist for older OSD tests, but the link overrides below ignore writes unless `test=1` is present. Normal production play uses the natural link model.

API version: `1`.

| Hook | Method | Purpose |
| --- | --- | --- |
| H1/H2 | `setQuality({ rc, video } \| null)` | Force RC and video quality from 0 to 1. `null` returns both to the model. The override drives flight failsafe and both OSDs. |
| H3 | `src/link/linkModel.ts` | Node-importable model. Exports CE/FCC ranges, bar thresholds, hysteresis constants, and `FAILSAFE_LOSS_S` (3.5). |
| H4 | `snapshot()` | Aircraft NED pose, home, pilot antenna, RC/video quality and bars, pad connection, failsafe/RTH phase, loss timer. |
| H5 | `step(seconds)` | Advances physics, input, link, and RTH, then refreshes the OSD. Returns physics time. |
| H6 | `placeAircraft`, `setRoute`, `useFlatWorld` | Place the craft without moving home. Seed a route. Switch to an unbounded flat world for 6 km and 10 km checks. Production Malecón bounds stay unchanged. |
| H7 | `losFixtures()` | Building, Fortaleza San Felipe, and terrain pairs with a clear comparison point, measured against the merged Malecón collision (`release/slice-1` at `623ed78`). |
| H8 | `setRegion`, `setRthAltitude`, `setGps`, `setSignalLostAction` | CE/FCC, RTH altitude 20–120 m (default 30), GPS on/off, signal-lost action `rth` \| `hover` \| `land`. |
| H9 | `osdReadback()` | Prompt text, RC and video bar counts, tone, and bounding boxes for both OSD looks. |
| H10 | `crashFixture`, `setTilt` | Upright crash, tip-over, water crash, and grounded tilt for the unchanged 25° arming rule. |
| H11 | `losCost()` | Last LOS milliseconds and raycast count. LOS raycasts run at 10 Hz. Budget: ≤ 0.5 ms per rendered frame. |
| H12 | `eventLog()` | Pad, link, failsafe, and arm transitions for replay. |

## Published decisions

- Default region: CE.
- RTH altitude: default 30 m, range 20–120 m. The DJI FPV User Manual does not print a default.
- Pilot antenna: 1.5 m above ground at the recorded home / takeoff point.
- Exactly 5 m and exactly 50 m use the 5–50 m return (current altitude, max 3 m/s). Closer than 5 m lands. Farther than 50 m climbs to the RTH altitude, or keeps current altitude if already higher, and returns at 13.5 m/s.
- Retrace follows the recorded route for up to 50 m. A shorter route retraces only as far as the start.
- Manual mode: the manual does not disable Failsafe RTH in Manual (it only excludes Low Battery RTH, p. 18). Aether auto-levels, switches to Normal, and runs Failsafe RTH. The Manual pause button on p. 42 also levels and switches to Normal.
- Pad disconnect is RC signal loss. The aircraft stays armed. Reconnect within 3.5 s restores control after the throttle passes hover. After 3.5 s the signal-lost action runs.
- Keyboard flight is never treated as a lost pad. Frame stalls do not disarm.
- Triangle cancels RTH or, held 1 s, starts manual RTH. Debug overlay moves to Share and only toggles with `?dev=1`. Keyboard cancel is G.
- Bars are 0–4. RC stays at 4 bars below 25% of regional range, then 3 / 2 / 1, and 0 beyond the range. Video uses earlier cuts: 20%, 42%, 66%, 90%.
