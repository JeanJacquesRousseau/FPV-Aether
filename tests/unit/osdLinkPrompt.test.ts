import { describe, expect, it } from "vitest";
import { linkTone, resolvePrompt } from "../../src/ui/osd/prompts";

const base = {
  armed: true,
  crashed: false,
  crashHint: null,
  signalLost: false,
  weakSignal: false,
  controllerDisconnected: false,
  batteryBand: "ok" as const,
  armHint: null,
  rth: false,
  rthCancelHint: null,
  failsafeHover: false,
};

describe("OSD link colours and prompts", () => {
  it("paints good, weak, and critical bars from the link state", () => {
    expect(linkTone(4, false)).toBe("good");
    expect(linkTone(3, false)).toBe("good");
    expect(linkTone(2, false)).toBe("weak");
    expect(linkTone(1, false)).toBe("critical");
    expect(linkTone(0, true)).toBe("critical");
  });

  it("shows Weak signal, Signal lost. RTH, cancel, and Controller disconnected", () => {
    expect(resolvePrompt({ ...base, weakSignal: true })?.text).toBe("Weak signal");
    expect(resolvePrompt({ ...base, weakSignal: true })?.tone).toBe("warn");
    expect(resolvePrompt({ ...base, signalLost: true })?.text).toBe("Signal lost. RTH");
    expect(resolvePrompt({ ...base, signalLost: true })?.tone).toBe("critical");
    expect(resolvePrompt({ ...base, rthCancelHint: "Signal restored — press △ to cancel RTH" })?.text).toBe(
      "Signal restored — press △ to cancel RTH",
    );
    expect(resolvePrompt({ ...base, controllerDisconnected: true, signalLost: true })?.text).toBe("Controller disconnected");
    expect(resolvePrompt({ ...base, controllerReconnected: true })?.text).toBe("Controller reconnected");
  });
});
