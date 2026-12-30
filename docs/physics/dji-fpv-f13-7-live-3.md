# DJI FPV: F13-7 and LIVE-3

### Extended vertical braking (F13-7) and Manual takeoff (LIVE-3)

The Manual takeoff drift from the Malecón promenade is recorded by QA as **LIVE-3** in the live report for b576606. LIVE-2 in that report is a separate frame-rate finding.

| ID | Criterion |
|---|---|
| `DJI-N-11`, `DJI-S-11` | In Normal and Sport, climb and descent, centre the vertical stick at any measured speed `|v0| ≥ 2 m/s`, whether accelerating or steady. Include Normal→Sport switches while holding full stick, centring 0.1, 0.2, 0.3, 0.4 and 0.5 s later; starts from rest; starts from half stick; and steady partial-speed flight. Average deceleration `v0² / (2 × maximum overshoot)` ≥ **5 m/s²**; maximum overshoot ≤ **v0²/10 + 0.5 m**; remain within `|vz| < 0.2 m/s` no later than **1.5 s (Normal)** or **2.5 s (Sport)** after centring; peak `|vz|` ≤ **cap + 5%**. Climb stops: peak deceleration ≤ **1 g** (9.81 m/s²). At most one velocity reversal above 0.05 m/s and altitude range < 0.5 m over the following 3 s. The braking jerk must vary continuously with v0. At-cap stopping distances must remain within **±0.1 m** of the previous values: Normal climb 5.117 m, Normal descent 4.009 m, Sport climb 15.775 m, Sport descent 7.383 m. |
| `DJI-M-05` | LIVE-3: on level ground in Manual, settle for 1 s, arm, idle for 0.3 s, then apply throttle **0.65, 0.75 and 1.0** with roll, pitch and yaw centred. Attitude change from arming until **+1 m AGL** ≤ **1°**. Maximum horizontal drift during the **3 s after lift-off** ≤ **0.5 m**. The aircraft must reach +1 m AGL and remain armed. |
| `DJI-M-06` | LIVE-3: on slopes of **1.68° and 5.1°**, at the promenade heading of 305°, the DJI FPV rests on all four feet. After 3 s, measure for 1 s disarmed and 0.3 s armed at idle: attitude matches the slope within **0.3°**, rocking ≤ 0.1°, angular rate ≤ 1°/s, and each foot's distance from the surface ≤ 1 mm. Then take off in Manual. Lift-off tilted by the slope angle is physically correct; report the resulting 3 s drift without gating on it. |

Run these checks in ISA and Malecón. DJI FPV acceptance suite now contains **106** checks (previously 88), each group above being one check per environment.

In a separate comparison run in Malecón air, 72 of 82 stops started at ≥ 2 m/s. Before the fix, 28/72 met the braking criteria; after it, 72/72 did. Minimum average deceleration improved from 1.575 to 5.315 m/s². The four at-cap overshoots were unchanged.


### Braking at centring and DJI FPV landing feet (F13-7, LIVE-3)

Enabled by default only for aircraft id `dji-fpv`. Other aircraft, including Avata 2 and Neo which share class `dji_fpv`, retain their previous braking unless they explicitly opt in.

When the pilot centres the vertical stick, latch `|v0|`, the measured vertical speed. If the reference acceleration still points along the motion, set it to zero, and pull a leading velocity reference back to the measured velocity. During that stop:

`J = max(verticalJerkMaxMps3, verticalBrakeJerkFactor × aMax² / |v0|)`

`aMax` is the mode's deceleration limit. This is continuous with respect to v0 for v0 > 0. The nominal ramp time is `aMax / J`, at most `|v0| / (verticalBrakeJerkFactor × aMax)`. `control.gps.verticalBrakeJerkFactor` is an engineering estimate, default **4.2** on DJI FPV and **0** on other aircraft, valid range 0–20. A value of 0 on DJI FPV disables adaptive jerk but retains the centring reset. Acceleration toward a new pilot command still uses the base jerk.

Optional `geometry.contact.feet[]` contains supporting spheres `{x, y, z, radiusM?}`. Centres are body FRD metres relative to the CG; default radius is 0.005 m. Default for `dji-fpv`:

- Front: x = +0.0745, y = ±0.0925, z = 0.0585, radius 0.005 m.
- Rear: x = −0.0485, y = ±0.0250, z = 0.0585, radius 0.005 m.

The feet bottoms and the existing frame bottom are all at z = 0.0635 m. An explicit `feet` array replaces the default; an empty array disables it. An explicit legacy `landingGear` without `feet` also suppresses the DJI FPV default. Other aircraft have no feet by default.

Only for aircraft with feet, `placeOnGround` aligns the aircraft to a slope while preserving heading. While the aircraft is upright (within 60° of the surface normal), ground contacts slower than 0.3 m/s use the resting spring instead of separate continuous-check impacts, preventing sustained rocking. Tipped aircraft and faster impacts use the original solver. Crash thresholds and the crash latch are unchanged. A gentle landing notification does not replace a bump or crash in the same contact episode.

Proposed catalog delta for `dji-fpv` (the built-in default already applies it):

```json
{
  "geometry": {
    "contact": {
      "frameBottomZM": 0.0635,
      "feet": [
        {
          "x": 0.0745,
          "y": -0.0925,
          "z": 0.0585,
          "radiusM": 0.005
        },
        {
          "x": 0.0745,
          "y": 0.0925,
          "z": 0.0585,
          "radiusM": 0.005
        },
        {
          "x": -0.0485,
          "y": -0.025,
          "z": 0.0585,
          "radiusM": 0.005
        },
        {
          "x": -0.0485,
          "y": 0.025,
          "z": 0.0585,
          "radiusM": 0.005
        }
      ]
    }
  },
  "control": {
    "gps": {
      "verticalBrakeJerkFactor": 4.2
    }
  }
}
```

### Gentle landing (F25-1) and braking after a mode switch (F25-2)

| ID | Criterion |
|---|---|
| `F25-1` | DJI FPV lands at **0.3–1.5 m/s** with throttle **0** at touchdown, in Normal, Sport or Manual, with 0–5° pitch or roll at contact, on flat ground or a slope. Observe for **10 s** after first contact. Impact slide, the maximum horizontal displacement from first contact to **0.5 s** after it, ≤ **3 cm**. Post-settle drift, the maximum horizontal displacement from the position at 0.5 s over **0.5–10 s**, ≤ **2 mm**. Final attitude ≤ **1°** from the ground normal (flat ground → final tilt ≤ 1°). The aircraft stays armed, with no re-flight or tip-over. A short initial bounce that returns to the ground is not re-flight. The final attitude is within the 8° gate of the rest-sleep state. |
| `F25-2` centring | After a mode switch between Normal and Sport, the braking criteria use the **actual v0 at centring**, not the cap of the new mode. For `|v0| ≥ 2 m/s`: maximum overshoot ≤ **v0²/10 + 0.5 m**; average deceleration `v0² / (2 × maximum overshoot)` ≥ **5 m/s²**; settle within **1.5 s** if `|v0| ≤ N cap × 1.05`, otherwise within **2.5 s**. N cap is the Normal ascent cap (8 m/s) for a climb and the Normal descent cap (7 m/s) for a descent. |
| `F25-2` held stick | Sport→Normal switch while the stick is held, starting above the Normal cap: `|vz|` decreases monotonically to ≤ **N cap × 1.05** within **(|v0| − N cap)/5 + 0.5 s**, and does not rise above N cap × 1.05 afterwards. Peak `|vz|` ≤ **previous (Sport) cap × 1.05**. |

The F25-1 matrix has **45 cases**, run in both ISA and Malecón: 3 modes (Normal, Sport, Manual) × 3 concrete surfaces (flat, 1.68° slope, 5.1° slope) × 5 approaches at heading 305° (level at 0.3, 0.7 and 1.5 m/s; 5° pitch at 0.7 m/s; 5° roll at 0.7 m/s). This criterion supersedes the earlier single limit of 2 cm over the whole 10 s, because a short slide after a one-foot impact on a slope is physical. F25-2 supersedes, for post-switch cases, the use of the new mode's cap in DJI-N/S-09, DJI-N/S-10 and DJI-N/S-11.

| Version | F25-1 cases passed | Worst impact slide | Worst drift 0.5–10 s | Worst final attitude error |
|---|---:|---:|---:|---:|
| Base 73c8fec | 9/45 | 1.36 cm | 18.84 mm | 17.95° |
| PR #25 head 97717b9 | 3/45 | 4.38 cm | 41.61 m | 42.37° |
| Fixed | 45/45 | 2.31 cm (2.34 cm in Malecón air) | 0.00 mm | 0.02° |

Implementation, enabled only for aircraft with feet while the aircraft is upright (within 60° of the surface normal): on landing at throttle ≤ 0.05, the rate-PID output and integrators are cleared, including across short bounces, so the integrator cannot wind up against the ground. Static friction holds the feet in the same step: when tangential contact speed is below 0.01 m/s and the required tangential impulse is within μ·N, the tangential velocity is cleared and the tangential displacement of that step is removed. When the pilot centres the vertical stick, a leading velocity reference is set to the actual vertical speed even if the aircraft is already decelerating, for aircraft with centre braking enabled.

The DJI FPV acceptance suite now contains **112** checks (previously 106).
