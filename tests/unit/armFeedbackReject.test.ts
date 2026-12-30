import { describe, expect, it, vi } from "vitest";
import { rumbleArmPulse } from "../../src/input/rumble";

describe("arm feedback rejections", () => {
  it("swallows a rejected rumble playEffect", async () => {
    const playEffect = vi.fn(() => Promise.reject(new Error("rumble blocked")));
    vi.stubGlobal("navigator", {
      getGamepads: () => [{ vibrationActuator: { playEffect } }],
    });
    expect(() => rumbleArmPulse(120)).not.toThrow();
    await Promise.resolve();
    expect(playEffect).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
});
