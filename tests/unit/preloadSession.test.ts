import { describe, expect, it } from "vitest";
import { PreloadSession, armingPrompt, bootStageLabel, canArm, stagePercent } from "../../src/preload/session";

describe("preload progress and arming gate", () => {
  it("reports stage percent and refuses arming until preload completes", () => {
    const session = new PreloadSession();
    session.begin("map");
    session.advance(0.5);
    const mid = session.snapshot();
    expect(mid.done).toBe(false);
    expect(mid.stage).toBe("map");
    expect(mid.percent).toBeGreaterThan(0);
    expect(mid.percent).toBeLessThan(100);
    expect(canArm(mid)).toBe(false);
    expect(armingPrompt(mid)).toMatch(/^Loading… \d+%$/);

    session.begin("physics");
    session.advance(1);
    session.complete();
    const done = session.snapshot();
    expect(done.done).toBe(true);
    expect(done.percent).toBe(100);
    expect(canArm(done)).toBe(true);
    expect(armingPrompt(done)).toBeNull();
  });

  it("maps preload stages onto the loader labels", () => {
    expect(bootStageLabel("map")).toBe("Downloading map");
    expect(bootStageLabel("textures")).toBe("Downloading map");
    expect(bootStageLabel("shaders")).toBe("Compiling graphics");
    expect(bootStageLabel("physics")).toBe("Warming physics");
    expect(bootStageLabel("done")).toBe("Ready");
  });

  it("weights stages evenly", () => {
    expect(stagePercent(0, 7, 0)).toBe(0);
    expect(stagePercent(6, 7, 1)).toBe(100);
    expect(stagePercent(3, 7, 0.5)).toBeCloseTo(50, 5);
  });
});
