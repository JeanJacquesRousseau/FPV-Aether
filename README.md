# Aether FPV

Aether FPV is a browser FPV drone simulator foundation. This first version is small and flyable: deterministic physics, DualShock 4 input, a practice field, and hooks for later aircraft assets and real-world maps.

## Run

```bash
npm install
npm run dev
```

Open the local URL Vite prints. `npm install` and `npm run build` copy Draco and Basis decoders into `public/` for 3D Tiles, so a production static build includes them.

The default build is served from `/`. Set `AETHER_BASE` (for example `/fpv/`) to host the same app under a sub-path. Runtime fetches, workers, fonts, maps, and `/version.json` follow `import.meta.env.BASE_URL`.

| Script | Purpose |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run build` | Typecheck and production build |
| `npm run build:cf` | Production build for Cloudflare under `/fpv/` into `dist-cf/` |
| `npm test` | Vitest unit tests |
| `npm run e2e` | Playwright smoke test |
| `npm run e2e:osd` | Production-build OSD visual tests |
| `npm run preview` | Preview the production build |

Playwright uses Chromium. If the browser is missing: `npx playwright install chromium`.

## Architecture

```
src/
  data/       catalog loaders and validators
  input/      DualShock 4, keyboard, calibration, localStorage settings
  sim/        fixed-timestep loop and render interpolation
  physics/    FlightModel interface, placeholder quad, and aether-physics-v1
  world/      World interface, test field, lazy-loaded 3D Tiles worlds
  render/     renderer, FPV/chase cameras, aircraft visuals
  ui/         menu, OSD, debug overlay, settings
  environment/ weather, wind, density, presets, and quality settings
docs/contracts/
  aircraft.md
  world.md
  environment.md
  input.md
```

The simulation runs at 1000 Hz (1 ms step, P-INT-01) with an accumulator. The rate stays configurable through `SimulationLoop`. After a stall the loop advances at most 50 substeps (P-INT-06, configurable) and drops the excess accumulated time so sim time slows instead of taking a larger dt. Rendering interpolates between the previous and current physics states. Catalog craft fly `aether-physics-v1` (NED/FRD reference model). `placeholder-quad` remains selectable with `?flightModel=placeholder-quad`. Physics state is published in NED/FRD; the renderer converts to glTF.

Physics sits behind `FlightModel` (`init` / `step` / `getState` / `reset`). Worlds sit behind `World` (`load` / `unload`, spawn points, ground height, collision raycast). See `docs/contracts/`.

## Controls

Mode 2 on a DualShock 4: left stick throttle (Y) and yaw (X), right stick pitch (Y) and roll (X). The throttle stick self-centers, so Settings offers:

- Center = 0%
- Full stick range maps 0–100%
- Center = hover / 50%
- Incremental

Keyboard fallback: WASD or arrows for pitch/roll (`W` is pitch forward / nose down), Q/E yaw, R/F throttle, Space arm, Backspace reset, C camera, `` ` `` debug, **P** weather. Canonical stick signs are documented in `docs/contracts/input.md`. DualShock 4 Options opens the weather menu and pauses the sim.

Default pad buttons: Cross arm, Circle reset, Square camera, Triangle RTH (press to cancel Failsafe or Smart RTH, hold 1 s to start RTH), Share debug. Axis indices are not hardcoded: standard mapping is the default, known non-standard DualShock 4 Bluetooth profiles are selected from the pad id, and Settings → Bind axes can detect each stick. Bindings persist per gamepad id in `localStorage`, along with deadzone, expo, invert, and calibration.

Keyboard RTH is **G**: hold 1 s to start RTH, press to cancel. A DualShock disconnect shows **Controller disconnected**. Simulated radio loss is separate: the link model holds a full CE link to about 6 km (FCC 10 km, selectable in Settings) and Failsafe RTH starts after 3.5 s of signal loss when home is recorded.

## Maps and keys

The test field and the real-world locations need no key. Puerto Plata, Cabarete, Montréal, and Olympic Stadium load Terrarium terrain and OSM buildings from the app origin. A Google Maps API key is optional and only enables photorealistic visuals after you turn that layer on. Cesium ion is not used. Do not commit keys.

Prefer the Settings fields on a deployed build. Vite inlines `VITE_` variables into the browser bundle.

## Add an aircraft

Add the physics-schema entry to `data/drone-catalog.json`, then run `node scripts/build-aircraft-catalog.mjs`. Required fields are listed in `docs/contracts/aircraft.md`. Aircraft render procedurally from catalog geometry. A glTF/GLB path is allowed only with an approved commercial-safe `visual.license`. Use a registered `flightModelId` (`aether-physics-v1` by default; `placeholder-quad` remains available). Run `npm test`.

## Add a map

Append a version 2 location to `public/data/locations.json` as described in `docs/contracts/world.md`. Run `npm run maps:build` for geodata sites. A new world must implement `World` and answer `getGroundDown` and `queryCollision` in local NED.

## Known limits

- `aether-physics-v1` is the physics-team v1.2 reference (no ground contact in the core; the app adapter clamps to queried ground so the craft stays on the field).
- Catalog physics values are the drone-models estimates. Hover endurance and some drag calibrations are still being tuned.
- No approved external airframe meshes are shipped. Procedural geometry is the default.
- Open-data chunks collide only after they have loaded; the drone is held at an unloaded boundary.
- Real-world spawn coordinates are provisional public-landmark approximations.
- Ville de Montréal 2020 LOD2 archives are multi-gigabyte 3DM/GML files; OSM extrusions fill Montréal until a converted LOD2 extract is committed.
- Google photorealistic coverage for the Dominican Republic is treated as unavailable.
