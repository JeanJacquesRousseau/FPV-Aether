import { describe, expect, it } from "vitest";
import type { RigidBodyState } from "../../src/physics/types";
import { FailsafeRthController } from "../../src/sim/failsafeRth";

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

function run(controller: FailsafeRthController, seconds: number, patch: Partial<Parameters<FailsafeRthController["step"]>[0]> = {}) {
  let last = controller.step({
    dt: 0,
    armed: true,
    homeRecorded: true,
    linkLost: false,
    linkRestored: true,
    rthPressed: false,
    rthHeldS: 0,
    flightMode: "normal",
    state: state(),
    home: { x: 0, y: 0, z: -2 },
    ...patch,
  });
  const steps = Math.round(seconds / 0.05);
  for (let i = 0; i < steps; i++) {
    last = controller.step({
      dt: 0.05,
      armed: true,
      homeRecorded: true,
      linkLost: false,
      linkRestored: true,
      rthPressed: false,
      rthHeldS: 0,
      flightMode: "normal",
      state: state(),
      home: { x: 0, y: 0, z: -2 },
      ...patch,
    });
  }
  return last;
}

describe("failsafe RTH state machine", () => {
  it("waits 3.5 s of link loss, then starts Failsafe RTH when home is recorded", () => {
    const controller = new FailsafeRthController();
    const early = run(controller, 3.4, { linkLost: true, linkRestored: false });
    expect(early.rthActive).toBe(false);
    expect(early.phase).toBe("pending");
    const started = run(controller, 0.2, { linkLost: true, linkRestored: false });
    expect(started.rthActive).toBe(true);
    expect(started.prompt).toBe("lost-rth");
    expect(started.override).not.toBeNull();
  });

  it("continues RTH after the link returns until the pilot cancels", () => {
    const controller = new FailsafeRthController();
    run(controller, 3.6, { linkLost: true, linkRestored: false });
    const restored = run(controller, 0.2, { linkLost: false, linkRestored: true });
    expect(restored.rthActive).toBe(true);
    expect(restored.prompt).toBe("rth-cancel");
    const cancelled = controller.step({
      dt: 0.05,
      armed: true,
      homeRecorded: true,
      linkLost: false,
      linkRestored: true,
      rthPressed: true,
      rthHeldS: 0,
      flightMode: "normal",
      state: state(),
      home: { x: 0, y: 0, z: -2 },
    });
    expect(cancelled.rthActive).toBe(false);
    expect(cancelled.override).toBeNull();
    const flying = run(controller, 0.2, { linkLost: false, linkRestored: true });
    expect(flying.phase).toBe("idle");
  });

  it("hovers when home is not recorded", () => {
    const controller = new FailsafeRthController();
    const result = run(controller, 3.6, { linkLost: true, linkRestored: false, homeRecorded: false });
    expect(result.phase).toBe("hover");
    expect(result.rthActive).toBe(false);
    expect(result.hoverActive).toBe(true);
    expect(result.prompt).toBe("hover");
  });

  it("switches Manual mode onto failsafe RTH", () => {
    const controller = new FailsafeRthController();
    const result = run(controller, 3.6, { linkLost: true, linkRestored: false, flightMode: "acro" });
    expect(result.rthActive).toBe(true);
    expect(result.switchToNormal).toBe(true);
  });

  it("starts a manual RTH after a 1 s hold", () => {
    const controller = new FailsafeRthController();
    const result = run(controller, 0.1, { rthHeldS: 1.0, linkLost: false, linkRestored: true });
    expect(result.rthActive).toBe(true);
  });
});
