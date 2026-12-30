/** Short DualShock 4 arm pulse. Missing actuators are ignored. */

export function rumbleArmPulse(durationMs = 120): void {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return;
  let pads: (Gamepad | null)[] = [];
  try {
    pads = [...navigator.getGamepads()];
  } catch {
    return;
  }
  for (const pad of pads) {
    const actuator = pad?.vibrationActuator;
    if (!actuator || typeof actuator.playEffect !== "function") continue;
    try {
      void Promise.resolve(
        actuator.playEffect("dual-rumble", {
          duration: durationMs,
          startDelay: 0,
          strongMagnitude: 0.55,
          weakMagnitude: 0.35,
        }),
      ).catch(() => undefined);
    } catch {
      // Some browsers expose the actuator and still reject the effect.
    }
  }
}
