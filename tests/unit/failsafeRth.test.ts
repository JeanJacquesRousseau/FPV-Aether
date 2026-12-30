import { describe, expect, it } from "vitest";
import type { RigidBodyState } from "../../src/physics/types";
import { FailsafeRthController, bandPhase } from "../../src/sim/failsafeRth";

function state(partial: Partial<RigidBodyState> = {}): RigidBodyState {
  return {
    position: { x: 120, y: 0, z: -30 },
    velocity: { x: 0, y: 0, z: 0 },
    orientation: { w: 1, x: 0, y: 0, z: 0 },
    angularVelocity: { x: 0, y: 0, z: 0 },
    armed: true,
    throttle: 0.5,
    time: 1,
    onGround: false,
    ...partial,
  };
}

function base(patch: Partial<Parameters<FailsafeRthController["step"]>[0]> = {}) {
  return {
    dt: 0.05,
    armed: true,
    homeRecorded: true,
    gpsAvailable: true,
    linkLost: false,
    linkRestored: true,
    rthPressed: false,
    rthHeldS: 0,
    flightMode: "normal",
    signalLostAction: "rth" as const,
    rthAltitudeM: 30,
    state: state(),
    home: { x: 0, y: 0, z: -2 },
    route: [{ x: 0, y: 0, z: -10 }, { x: 120, y: 0, z: -30 }],
    ...patch,
  };
}

function run(controller: FailsafeRthController, seconds: number, patch: Partial<Parameters<FailsafeRthController["step"]>[0]> = {}) {
  let last = controller.step(base({ dt: 0, ...patch }));
  const steps = Math.round(seconds / 0.05);
  for (let i = 0; i < steps; i++) last = controller.step(base(patch));
  return last;
}

describe("failsafe RTH state machine", () => {
  it("does not start RTH at 3.5 s and starts after more than 3.5 s", () => {
    const controller = new FailsafeRthController();
    const at = run(controller, 3.5, { linkLost: true, linkRestored: false });
    expect(at.rthActive).toBe(false);
    const after = run(controller, 0.1, { linkLost: true, linkRestored: false });
    expect(after.rthActive).toBe(true);
    expect(after.prompt).toBe("lost-rth");
  });

  it("keeps RTH after the link returns until Triangle cancels", () => {
    const controller = new FailsafeRthController();
    run(controller, 3.6, { linkLost: true, linkRestored: false });
    const restored = run(controller, 0.2, { linkLost: false, linkRestored: true });
    expect(restored.rthActive).toBe(true);
    expect(restored.prompt).toBe("rth-cancel");
    const cancelled = controller.step(base({ rthPressed: true }));
    expect(cancelled.rthActive).toBe(false);
  });

  it("hovers then can land when home is not recorded", () => {
    const controller = new FailsafeRthController();
    const result = run(controller, 3.6, { linkLost: true, linkRestored: false, homeRecorded: false });
    expect(result.phase).toBe("hover");
    expect(result.rthActive).toBe(false);
  });

  it("uses the published distance bands", () => {
    const home = { x: 0, y: 0, z: 0 };
    expect(bandPhase({ state: state({ position: { x: 4.9, y: 0, z: -10 } }), home, rthAltitudeM: 30 })).toBe("rth-land");
    expect(bandPhase({ state: state({ position: { x: 5, y: 0, z: -10 } }), home, rthAltitudeM: 30 })).toBe("rth-cruise");
    expect(bandPhase({ state: state({ position: { x: 50, y: 0, z: -10 } }), home, rthAltitudeM: 30 })).toBe("rth-cruise");
    expect(bandPhase({ state: state({ position: { x: 80, y: 0, z: -10 } }), home, rthAltitudeM: 30 })).toBe("rth-climb");
  });

  it("switches Manual mode onto failsafe RTH", () => {
    const controller = new FailsafeRthController();
    const result = run(controller, 3.6, { linkLost: true, linkRestored: false, flightMode: "acro" });
    expect(result.rthActive).toBe(true);
    expect(result.switchToNormal).toBe(true);
  });
});
