# Link and failsafe test hooks

Hooks are installed only when the page is opened with `?test=1`. The installer is `src/test/aetherTestHooks.ts`, loaded with a dynamic import. Without `?test=1`, `window.__AETHER_TEST__`, `window.__aetherTest`, and `window.__AETHER_LINK_TEST__` are absent.

API version: `1`. The same object is published on all three names.

| Method | Purpose |
| --- | --- |
| `advance(seconds)` / `step(seconds)` | Advance physics, input, link, and RTH. Returns environment time. |
| `setArmed(armed)` | Force arm or disarm. |
| `setFailsafe(lost)` | Force or clear a lost link. |
| `setLinkQuality(quality \| null)` | Force RC quality. `null` returns to the model. |
| `setQuality({ rc, video } \| null)` | Force RC and video quality. |
| `getLink()` | Last link sample. |
| `snapshot()` | Position, home, link, pad-lost flag, failsafe phase, armed flag. |
| `placeAircraft(north, east, down)` | Move the craft. Home stays where it was recorded. |
| `osdReadback()` | Prompt text, RC and video bars, tone, look, and bounding boxes. |
| `eventLog()` | Pad-loss and failsafe phase lines recorded while hooks are installed. |
| `losCost()` | Last LOS milliseconds and raycast count. |
| `losFixtures()` | Named Malecón LOS pairs. |
| `setRegion("CE" \| "FCC")` | Radio region. |
| `setRthAltitude(metres)` | RTH altitude, clamped to 20–120 m. |
| `setSignalLostAction("rth" \| "hover" \| "land")` | Signal-lost action. |
| `setGps(available)` | GPS available flag used by failsafe. |
| `setFlightMode(mode)` | Flight mode. |
| `setBodyAttitude(pitchDeg, rollDeg)` | Set pitch and roll, keeping yaw. |
| `setPaused(paused)` | Pause the sim. |
| `setRenderFrozen(frozen)` | Freeze rendering. |
| `setBatterySoc(soc)` | Battery state of charge. |
| `setOsdLook("dji" \| "analog")` | OSD look. |
| `resetPose()` | Respawn and reset the OSD timer. |
| `attitude()` | Current pitch and roll. |
| `osdHorizon()` / `cameraHorizon()` | Horizon offsets used by the OSD visual tests. |
| `analogBoxes()` / `analogGlyphWidth()` / `analogGridShown()` / `setAnalogGrid(visible)` | Analog OSD inspection. |
| `displayedSpeedMps()` | Speed last drawn by the OSD. |

`src/link/linkModel.ts` is the Node-importable link model.

## Published decisions

- Default region: CE.
- RTH altitude: default 30 m, range 20–120 m.
- Pilot antenna: 1.5 m above ground at the recorded home.
- Exactly 5 m and exactly 50 m use the 5–50 m return. Closer than 5 m lands. Farther than 50 m climbs to the RTH altitude and returns at 13.5 m/s.
- RC bars and RC loss use the same margin. At the published range in clear LOS the margin is 0, bars are 0, and the link is lost. Video uses a shorter range.
- Bar changes use 5% of a band as hysteresis, 1 s before dropping a bar, and 0.5 s before raising one.
- Manual mode on controller loss is an Aether design decision. The DJI FPV User Manual failsafe section (pp. 18–19 and 36) does not state Manual behaviour. Aether switches to Normal immediately, shows `Controller disconnected — switched to Normal`, and starts the signal-lost action after 3.5 s.
- RC loss ignores stick input and brakes to a hover during the 3.5 s grace. Video-only loss keeps stick control. The prompt is `Signal lost` during the grace and `Failsafe RTH` after RTH starts.
- The flown route stops recording when RTH starts and clears on arm and reset. Failsafe RTH retraces the last 50 m of that path in reverse, sampled every 1 m.
- Closer than 5 m from home, RTH lands immediately and does not retrace. Returns use Sport limits so the cruise can hold 13.5 m/s, then slow inside 10 m and land within 1.5 m of home.
- Cancel is the Triangle or G press edge. A new manual RTH needs a fresh 1 s hold that starts after that button is released.
- After reconnect or RTH cancel, throttle stays at hover until the stick has been centred for 150 ms, then blends to the stick over 250 ms. The prompt is `Controller reconnected — centre throttle`.
- A replacement pad is accepted at any index when its mapping is `standard` or its id contains Sony `054c` and product `05c4`, `09cc`, or `0ce6`.
