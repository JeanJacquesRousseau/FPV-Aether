/** Short DualShock 4 arm pulse. Missing actuators are ignored. */

export function rumbleArmPulse(durationMs = 120): void {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return;
  const pads = navigator.getGamepads();
  for (const pad of pads) {
    const actuator = pad?.vibrationActuator;
    if (!actuator || typeof actuator.playEffect !== "function") continue;
    try {
      void actuator.playEffect("dual-rumble", {
        duration: durationMs,
        startDelay: 0,
        strongMagnitude: 0.55,
        weakMagnitude: 0.35,
      });
    } catch {
      // Some browsers expose the actuator and still reject the effect.
    }
  }
}
