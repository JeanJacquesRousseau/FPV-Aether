# Input contract

All pilot commands use one canonical RC frame, modeled on Betaflight `rcCommand`. Keyboard, standard Gamepad mapping, known DualShock 4 profiles, Bind axes, and user Invert all resolve into this frame before physics runs.

## Canonical RC frame

| Channel | Range | + direction | Aircraft response |
| --- | --- | --- | --- |
| throttle | 0 .. 1 | stick up | more thrust |
| roll | -1 .. 1 | stick right | roll right |
| pitch | -1 .. 1 | stick **forward** | nose **down** |
| yaw | -1 .. 1 | stick right | yaw right |

Gamepad API Y axes read **negative** when the stick is pushed up or forward. The mapping profile supplies the hardware invert that turns those raw axes into this frame.

Keyboard: `W` / ArrowUp is pitch forward (`+1`, nose down). `S` / ArrowDown is pitch back (`-1`, nose up).

Bind axes prompts:

- yaw fully right → canonical yaw `+1`
- throttle fully up → canonical throttle axis `+1`
- roll fully right → canonical roll `+1`
- pitch fully **back** → canonical pitch `-1`

## Config resolution

Later layers override earlier ones:

1. Defaults
2. Mapping profile (`standard`, or a known non-standard DualShock 4 layout)
3. Per-pad bindings from Bind axes
4. User overrides (Invert, button indices, deadzone, expo)

User Invert and button bindings always apply. Invert composes with the resolved hardware invert (`hardware XOR user`).

A connected pad whose `mapping` is empty or unknown cannot arm until Bind axes has been saved for that pad id. Standard mapping and known DualShock 4 profiles may arm without the wizard.

## Arming and failsafe

- Arming requires throttle `<= 0.05`. A blocked arm shows `THROTTLE` on the OSD.
- Arming also requires a fresh rising edge of the arm input. The press must happen after the pad has been seen released, and after any connect, disarm, or failsafe. A button held through a failsafe never arms.
- A `mapping: ""` pad with no saved binding stays unconfirmed. A still pose can match either layout, so rest alone never confirms. Arming is blocked and nothing is cached until Bind axes is saved, or a discriminating change that exactly one profile can explain: a candidate trigger axis moves off −1 toward +1 while that profile's stick axes stay within ±0.1, or a stick axis returns from ±1 to 0 and that axis is a stick under only one profile. Until then the prompt is `BIND AXES` with a hint to press L2 or R2 once. Only a confirmed layout is cached, keyed by pad id, axis count, button count, and mapping. The confirmed profile is locked while armed and is identified again on every new connect while disarmed. A shape mismatch requires Bind axes.
- The armed controller is latched by gamepad index and id. Another pad never takes over while armed.
- RX loss fires only on `gamepaddisconnected`, the latched pad missing from `navigator.getGamepads()`, or `connected === false`. An unchanged timestamp is not treated as loss. A timestamp that stays frozen for 10 s or more is a warning only.
- A disconnect counts as loss only when the pad matches the latched pad's index and id. Keyboard-only flight is not affected by pad disconnects.
- While a `mapping: ""` layout is unconfirmed, gamepad commands stay neutral: throttle 0 and sticks 0.
- A `gamepaddisconnected` event timestamps the loss immediately with `performance.now()`. A silent loss uses the last frame the pad was present. If the next frame runs after the grace, the input layer enters stage 2 before any physics step, even if the pad is already back. A reconnect within the grace still recovers.
- While armed, a wall-clock gap between input samples larger than the 0.3 s grace is an unverified link. The first sample after that gap enters failsafe stage 2 before any physics step, even if the pad is present. A gap at or under the grace keeps the existing behaviour. This covers a silent remove-and-restore during a stall, a tab switch, and a long stall with the pad still connected.
- After any failsafe or disconnect, the confirmed layout for that pad is dropped unless a saved user binding matches the new shape key. Arming then needs a fresh discriminating change or Bind axes.
- A connect or disconnect event, or a change of index, axis count, button count, or mapping, clears the cached fingerprint for that slot and returns the pad to the unconfirmed state. Saved bindings are kept and revalidated against the current shape.
- A reconnect seeds the arm button's previous state from the current press. A button held across the reconnect does not arm until it is released and pressed again.
- While armed, the locked layout stays in place. If the pad's reported shape changes and the locked mapping cannot be read from that shape, the change is treated as RX loss. The mapping never switches while armed.
- Failsafe stage 1 holds the last command for about 0.3 s of wall-clock time, measured with `performance.now()` in the input layer. If the same latched pad returns before that wall time ends, stage 1 cancels and flight continues. If wall time since the loss is already past the grace when the next frame runs, including after an animation-frame suspension, the input layer enters stage 2 and disarms before any physics step. The physics core stays deterministic: it receives the resulting arm-state and RC-frame events. A replay records those events, not wall-clock timestamps.
- After stage 2 the latch is released. Any connected, mapped pad can arm with throttle low and becomes the new latched pad.

## Restore defaults

Settings can restore global input defaults and clear the current pad's saved bindings.
