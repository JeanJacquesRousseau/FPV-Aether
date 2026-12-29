# DJI FPV (2021) — Procedural Three.js Model for Aether FPV

Self-contained, license-clean procedural Three.js airframe for the **DJI FPV (2021)** (`id: "dji-fpv"`), tuned for strong tropical sunlight (Puerto Plata Malecón showcase).

- **Module:** `/workspace/fpv-sim/models/dji-fpv/buildDjiFpv.ts` (zero runtime dependencies beyond `three`)
- **Preview app:** `/workspace/fpv-sim/models/dji-fpv/preview/` (Vite + Three.js, procedural tropical sky + IBL, orbit controls, RPM/tilt/LOD/LED controls)
- **Screenshots:** `/workspace/fpv-sim/models/dji-fpv/screens/` (`three-quarter.png`, `three-quarter-spinning.png`, `front.png`, `side.png`, `top.png`, `fpv.png`)
- **License:** Project-owned procedural geometry and procedural canvas textures; no third-party meshes, no third-party HDRIs, no DJI logos/wordmarks/trade dress.

---

## Integration Steps for FPV Developer

1. **Copy the module** into `FPV-Aether/src/render/djiFpvModel.ts` (or import directly from `buildDjiFpv.ts`). It imports only `three`.
2. **Hook into `loadAircraftVisual` / `createProceduralAircraft`** in `src/render/aircraftVisual.ts`:
   ```ts
   import { buildDjiFpv, type DjiFpvModelHandle } from "./djiFpvModel";

   // Inside loadAircraftVisual(aircraft):
   if (aircraft.id === "dji-fpv") {
     const handle = buildDjiFpv({
       includePointLights: false, // keep false for multi-instance perf; the preview also passes false
       initialCameraTiltDeg: aircraft.camera.uptiltDeg,
       initialLedEnabled: true,
     });
     return { root: handle.root, source: "procedural", propPivots: handle.propPivots };
   }
   ```
3. **Propeller updates:** Either keep `updateAircraftVisual` (all pivots are named `prop_0`..`prop_3` with child `prop_i-blades` and `prop_i-blur`, matching PR #2's `collectPropPivots`) **or** call `handle.updateMotors([w0, w1, w2, w3], dt)` / `handle.setPropRpm(fraction, dt)` for smooth 15%→35% blade-to-blur crossfade.
4. **FPV camera:** Attach the FPV `PerspectiveCamera` to `handle.cameraMount` (named `camera_mount`, positioned at `[0, 0.008, -0.0955]` m, facing `-Z`, `+Y` up). Call `handle.setCameraTilt(deg)` to drive the 1-axis gimbal pitch (clamped to `[-50°, +58°]`). Set `near = 0.008` m and `vFov = 2 * atan(tan(hFov / 2) / aspect)` with `hFov = 130.7°` (`renderFovHorizontalDeg`).
5. **Catalog update:** Copy the updated `/workspace/fpv-sim/drone-catalog.json` into `FPV-Aether/data/drone-catalog.json` and run `node scripts/build-aircraft-catalog.mjs`.
6. **Cleanup:** Call `handle.dispose()` when unloading/switching aircraft.

---

## Exported API (`buildDjiFpv.ts`)

| Export | Type / Signature | Purpose |
|---|---|---|
| `DJI_FPV_SPECS` | `const` object | Official dimensions, wide-X motor positions, prop specs, camera mount, LEDs, LOD budgets |
| `buildDjiFpv(options?)` | `(DjiFpvBuildOptions) => DjiFpvModelHandle` | Full model builder returning root, LOD, pivots, cameraMount, runtime controls, bounds & triangle counters |
| `createDjiFpvGroup(options?)` | `(DjiFpvBuildOptions) => THREE.Group` | Drop-in group factory matching `createProceduralAircraft` |

### `DjiFpvModelHandle` Methods
- `setPropRpm(rpmFraction: number, dt: number)` — uniform normalized spin (`0..1`) with 15%–35% blade→blur crossfade
- `updateMotors(omegaRadS: readonly [number, number, number, number], dt: number)` — per-motor physical rad/s update
- `resetPropAngles()` — snaps all 4 props back to exact symmetric rest angles
- `setLedsEnabled(enabled: boolean)` / `setAuxLightEnabled(enabled: boolean)` / `setFrontLedColor(color)`
- `setCameraTilt(deg: number)` — pitches `camera_mount` and visible gimbal housing (clamped `[-50, 58]`)
- `setForcedLod(level: 0 | 1 | 2 | null)` — locks LOD for preview/QA or restores automatic distance LOD
- `getTriangleCounts()` — returns `{ lod0, lod1, lod2 }`
- `measureBounds({ includeProps?, lodLevel? })` — measures world-space AABB in meters
- `dispose()` — disposes all owned geometries, materials, and procedural canvas textures

---

## Named Scene Graph Parts

- **Root:** `aircraft-dji-fpv` (scale `[1, 1, 1]`, +Y up, −Z forward, +X right, origin at CoM, `groundOffsetM = 0.0635`)
- **Camera mount:** `camera_mount` at `[0, 0.008, -0.0955]` m
- **LOD container:** `airframe-lod` → `dji-fpv-lod0`, `dji-fpv-lod1`, `dji-fpv-lod2`
- **Fuselage:** `fuselage` (`canopy_shell`, `lower_chassis`, `nose_cheek_left/right`, `nose_brow`, `side_vent_left/right`, `forward_vision_left/right`, `downward_vision_left/right`, `downward_ir_sensor`)
- **Battery:** `battery_pack` (`battery_body`, `battery_buckle_left/right`, `battery_power_button`, `battery_led_0..3`, `battery_power_lead`)
- **Gimbal:** `gimbal_assembly` → `gimbal_yoke_left/right`, `gimbal_tilt_motor`, `gimbal_pitch_pivot` → `camera_body`, `camera_lens_barrel`, `camera_lens_glass`
- **Arms & Motors:** `arms` (`arm_rr/fr/rl/fl`, `motor_bumper_rr/fr/rl/fl`), `motors` (`motor_0..3` with `_pod`, `_stator`, `_bell`, `_shaft`)
- **Propellers (AC-PROP-01):** `propellers` → `prop_0..3` (`prop_i-hub`, `prop_i-mark` on CW, `prop_i-blades` → `prop_i-blade-0..2`, `prop_i-blur`)
- **Landing Gear & Antennas:** `landing_gear` (`landing_gear_fl/fr`, `landing_foot_fl/fr`, `landing_skid_rl/rr`, `landing_foot_rl/rr`, `antenna_rear_left/right`)
- **LEDs:** `leds` (`led_front_left/right`, `led_arm_front_left/right`, `led_rear_left/right`, `led_bottom_aux`)

---

## Verified Dimensions & LOD Budgets

| Metric | Official DJI FPV | Measured (LOD0) | Error / Budget |
|---|---|---|---|
| Length (Z) with props | 255.0 mm | 256.19 mm | +0.47% (≤ ±1%) |
| Width (X) with props | 312.0 mm | 314.08 mm | +0.67% (≤ ±1%) |
| Height (Y) | 127.0 mm | 127.00 mm | 0.00% (≤ ±1%) |
| Width (X) without props | 232.0 mm | 232.00 mm | 0.00% |
| Fuselage length without props | 178.0 mm | 178.00 mm (196.06 mm incl. motor pods) | See Known Deviations |
| Diagonal wheelbase | 245.0 mm | 245.05 mm | +0.02% |
| Prop blade radial span (AC-PROP-01) | [16.15, 67.30] mm | [16.15, 67.30] mm | Exact (all 4 props) |
| LOD0 triangles | ≤ 12,000 | 4,850 | 40.4% of budget |
| LOD1 triangles | ≤ 4,000 | 2,872 | 71.8% of budget |
| LOD2 triangles | ≤ 1,200 | 1,172 | 97.7% of budget |

---

## Official Sources Table

| Parameter | Value | Source |
|---|---|---|
| Takeoff weight (AUW) | 795 g (incl. 295 g 6S 2000 mAh LiPo) | [DJI FPV Support Specs](https://www.dji.com/support/product/dji-fpv), [User Manual v1.2 p. 60, 62](https://dl.djicdn.com/downloads/DJI_FPV/DJI_FPV_User_Manual_EN.pdf) |
| Dimensions | 255 × 312 × 127 mm (with props); 178 × 232 × 127 mm (without props) | [DJI FPV Support Specs](https://www.dji.com/support/product/dji-fpv), [User Manual v1.2 p. 60](https://dl.djicdn.com/downloads/DJI_FPV/DJI_FPV_User_Manual_EN.pdf) |
| Diagonal distance | 245 mm | [DJI FPV Support Specs](https://www.dji.com/support/product/dji-fpv), [User Manual v1.2 p. 60](https://dl.djicdn.com/downloads/DJI_FPV/DJI_FPV_User_Manual_EN.pdf) |
| Propellers | 5328S, 3-blade, 13.46 × 7.11 cm (5.3 in), Nylon + Glass fiber | [DJI Propeller Specs](https://support.dji.com/help/content?customId=01700006559&lang=en&spaceId=17) |
| Speeds & acceleration | N: 15 m/s (8 up / 7 down), S: 27 m/s (15 up / 10 down), M: 39 m/s, 0–100 km/h in 2 s | [DJI FPV Support Specs](https://www.dji.com/support/product/dji-fpv), [User Manual v1.2 p. 60–61](https://dl.djicdn.com/downloads/DJI_FPV/DJI_FPV_User_Manual_EN.pdf) |
| Endurance | ~20 min max flight (40 km/h, windless); ~16 min hover (windless) | [DJI FPV Support Specs](https://www.dji.com/support/product/dji-fpv), [User Manual v1.2 p. 61](https://dl.djicdn.com/downloads/DJI_FPV/DJI_FPV_User_Manual_EN.pdf) |
| Camera sensor & lens | 1/2.3" CMOS 12 MP; 150° FOV (50/100 fps) / 142° (60/120 fps); 14.66 mm equiv; f/2.8; FF 0.6 m–∞ | [DJI FPV Support Specs](https://www.dji.com/support/product/dji-fpv), [User Manual v1.2 p. 62, 68](https://dl.djicdn.com/downloads/DJI_FPV/DJI_FPV_User_Manual_EN.pdf) |
| Video & Goggles V2 | 4K 3840×2160 50/60p, 1080p 50/60/100/120p (16:9); Goggles V2 1440×810 (16:9) 144 Hz, 30–54° FOV | [User Manual v1.2 p. 62–63](https://dl.djicdn.com/downloads/DJI_FPV/DJI_FPV_User_Manual_EN.pdf) |
| Gimbal | Single-axis tilt + electronic roll (≤10°, RockSteady); controllable −50° to +58°, mechanical −65° to +70°, 60°/s | [DJI FPV Support Specs](https://www.dji.com/support/product/dji-fpv), [User Manual v1.2 p. 61](https://dl.djicdn.com/downloads/DJI_FPV/DJI_FPV_User_Manual_EN.pdf) |
| LEDs & Antennas | Front LEDs & Frame Arm LEDs (solid blue default, customizable), Rear Status Indicators (green normal), White Auxiliary Bottom Light; antennas integrated in front landing gear | [User Manual v1.2 p. 10, 17, 20](https://dl.djicdn.com/downloads/DJI_FPV/DJI_FPV_User_Manual_EN.pdf) |

---

## Known Deviations & Design Notes

1. **No-prop length including motor pods (196.1 mm vs 178.0 mm published):** The fuselage nose-to-battery length is exactly 178.0 mm (`z ∈ [-0.089, +0.089]` m). With symmetric wide-X motor coordinates (`x = ±91.57 mm, z = ±81.41 mm`) required to simultaneously satisfy the 245.0 mm diagonal and the 255 × 312 mm with-props bounding box, the 15.5 mm-radius motor pods extend to `z = ±96.91 mm` (196.06 mm overall).
2. **Single-axis gimbal vs "gimbal-less" brief wording:** The real DJI FPV (2021) has a single-axis (tilt) mechanical gimbal plus electronic roll stabilization; the model and catalog implement the real 1-axis tilt gimbal (`-50° to +58°` controllable).
3. **Propeller spin direction:** Follows the Aether FPV / Betaflight canonical props-in `spinDir = [-1, +1, +1, -1]` (RR CW, FR CCW, RL CCW, FL CW). Actual DJI motor spin directions were not independently bench-verified.
4. **License cleanliness:** All surfaces, canopy curvature, and vent details are original procedural geometry inspired by the DJI FPV silhouette, with no DJI wordmarks, logos, or copied CAD/meshes.

---

## Final Integration Notes (frozen)

- **Canonical file:** models/dji-fpv/buildDjiFpv.ts. Import only this file.
- **Do not import** buildDjiFpv.v1.ts, buildDjiFpv.pre-wedge.ts, or any other *.v1.ts / *.pre-*.ts backup. Those are history only.
- **includePointLights defaults to false.** The LED lenses stay emissive meshes. Turning the point lights on washes the charcoal body blue in daylight, so leave the default unless a night scene specifically needs the spill.
- **Camera mount alignment:** the camera_mount node is at the model's lens front-nodal position [0, 0.008, -0.0955] m. Method: read the node's world position from the built LOD0 graph; it sits 1.8 mm ahead of the front of camera_lens_glass (glass front z = -0.0937 m), on the lens axis (x = 0, y = 0.008 m). drone-catalog.json, dji-fpv catalog.rendering.cameraMount.positionM, was updated from [0, 0.008, -0.089] to [0, 0.008, -0.0955] to match. Only that field changed; the previous catalog is drone-catalog.json.pre-cam. The catalog positionMethod text still describes the older -0.089 m nose plane and was left unchanged on purpose.
- **Local evidence:** reference-local/ and screens/compare-*.png contain DJI reference imagery and are excluded by models/dji-fpv/.gitignore. Do not copy them into the app.
- **Prop sweep:** verify-model.ts asserts AC-PROP-01.11 (no non-propeller mesh enters any propeller swept cylinder) on LOD0, LOD1 and LOD2.

### Known differences from the real DJI FPV
- The fuselage is a faceted, blocky shell. The real aircraft is a smoother, more sculpted wedge with rounded shoulders and a blended nose.
- From the side, a dark band remains along the lower flank at arm height, and the blade-band fillers toward the nose and tail sit inboard of the upper shell, so the side is not one continuous outer skin.
- The battery is flanked by raised side cheeks and bridged at the canopy rear, but from the side it still reads as a separate rectangular block behind the canopy rather than a fully blended rear deck. The bridge adds a small dark facet at the canopy-to-battery step.
- The front legs are broad swept blades, closer to the real antenna legs, but they are flat extrusions and lack the real legs' curved, tapered surfacing and the molded antenna detail.
- The nose camera sits in a boxy recess; the real gimbal is rounder and more deeply faired into the nose.
- Arms, motor bells and prop hubs are simplified faceted forms without the real panel lines, screws or sculpted motor-pod shapes.
- No DJI logos, wordmarks or printed markings, by license choice.
- Length without propellers including motor pods is 196.06 mm versus the published 178 mm fuselage length (see deviation 1).
