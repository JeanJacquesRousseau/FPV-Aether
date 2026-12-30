import { describe, expect, it } from "vitest";
import type { RigidBodyState } from "../../src/physics/types";
import { FailsafeRthController, bandPhase, sampleRetracePath } from "../../src/sim/failsafeRth";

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
    rthDown: false,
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
    expect(at.prompt).toBe("lost");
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
    expect(bandPhase({ state: state({ position: { x: 5, y: 0, z: -10 } }), home, rthAltitudeM: 30 })).toBe("rth-approach");
    expect(bandPhase({ state: state({ position: { x: 50, y: 0, z: -10 } }), home, rthAltitudeM: 30 })).toBe("rth-cruise");
    expect(bandPhase({ state: state({ position: { x: 80, y: 0, z: -10 } }), home, rthAltitudeM: 30 })).toBe("rth-climb");
  });

  it("switches Manual mode onto failsafe RTH", () => {
    const controller = new FailsafeRthController();
    const result = run(controller, 3.6, { linkLost: true, linkRestored: false, flightMode: "acro" });
    expect(result.rthActive).toBe(true);
    expect(result.switchToNormal).toBe(true);
  });

  it("lands immediately under 5 m and does not retrace", () => {
    for (const dist of [2.4, 4.9]) {
      const controller = new FailsafeRthController();
      const result = run(controller, 3.6, {
        linkLost: true,
        linkRestored: false,
        state: state({ position: { x: dist, y: 0, z: -12 } }),
        route: lRoute(),
      });
      expect(result.phase, `${dist} m`).toBe("rth-land");
    }
    const far = new FailsafeRthController();
    const result = run(far, 3.6, {
      linkLost: true,
      linkRestored: false,
      state: state({ position: { x: 5.1, y: 0, z: -12 } }),
      route: lRoute(),
    });
    expect(result.phase).not.toBe("rth-land");
  });

  it("retraces an L-shaped path backwards within 2 m", () => {
    const route = lRoute();
    const path = sampleRetracePath(route, 50, 1);
    expect(path.length).toBeGreaterThan(40);
    let pos = { ...route[route.length - 1]! };
    const controller = new FailsafeRthController();
    run(controller, 3.6, {
      linkLost: true,
      linkRestored: false,
      state: state({ position: pos }),
      route,
      home: { x: 0, y: 0, z: -2 },
    });
    expect(controller.phase).toBe("rth-retrace");
    for (let i = 0; i < 80 && controller.phase === "rth-retrace"; i++) {
      const target = controller.currentRetraceTarget();
      if (!target) break;
      const dx = target.x - pos.x;
      const dy = target.y - pos.y;
      const dist = Math.hypot(dx, dy) || 1;
      const step = Math.min(1, dist);
      pos = { x: pos.x + (dx / dist) * step, y: pos.y + (dy / dist) * step, z: pos.z };
      expect(distanceToPolyline(pos, path)).toBeLessThanOrEqual(2);
      controller.step(base({
        linkLost: true,
        linkRestored: false,
        state: state({ position: pos }),
        route,
      }));
    }
    expect(controller.phase).not.toBe("rth-retrace");
  });

  it("does not restart RTH until Triangle is released after a cancel", () => {
    const controller = new FailsafeRthController();
    run(controller, 3.6, { linkLost: true, linkRestored: false });
    run(controller, 0.2, { linkLost: false, linkRestored: true });
    const cancelled = controller.step(base({ rthPressed: true, rthDown: true, rthHeldS: 1.4 }));
    expect(cancelled.rthActive).toBe(false);
    const held = run(controller, 1.2, { rthDown: true, rthHeldS: 1.4, linkLost: false, linkRestored: true });
    expect(held.rthActive).toBe(false);
    controller.step(base({ rthDown: false, rthHeldS: 0 }));
    const restarted = run(controller, 1.1, { rthDown: true, rthHeldS: 1.1, linkLost: false, linkRestored: true });
    expect(restarted.rthActive).toBe(true);
  });
});

function lRoute() {
  const route = [];
  for (let x = 0; x <= 40; x += 2) route.push({ x, y: 0, z: -12 });
  for (let y = 2; y <= 40; y += 2) route.push({ x: 40, y, z: -12 });
  return route;
}

function distanceToPolyline(point: { x: number; y: number }, path: { x: number; y: number }[]): number {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    best = Math.min(best, distanceToSegment(point, path[i - 1]!, path[i]!));
  }
  return best;
}

function distanceToSegment(point: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / len2));
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t));
}
