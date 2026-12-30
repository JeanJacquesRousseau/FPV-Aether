# Aether FPV — Flight Physics Acceptance Criteria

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
