import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { STANDARD_BINDINGS } from "../../src/input/bindings";
import { ds4ControlRows, keyboardControlRows, requiredControlBindings } from "../../src/input/controlGuide";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("controls guide", () => {
  it("lists every keyboard and DualShock binding from the input source", () => {
    const keyboard = readFileSync(join(root, "src/input/keyboard.ts"), "utf8");
    for (const code of ["Space", "Backspace", "KeyC", "KeyH", "KeyM", "KeyP", "Backquote", "BracketLeft", "BracketRight", "KeyW", "KeyS", "KeyA", "KeyD", "KeyQ", "KeyE", "KeyR", "KeyF"]) {
      expect(keyboard).toContain(code);
    }
    const rows = requiredControlBindings(false);
    expect(rows).toContain("Arm / disarm:Space");
    expect(rows).toContain("Throttle:R / F");
    expect(rows).toContain("Pitch:W / S");
    expect(rows).toContain("Roll:A / D");
    expect(rows).toContain("Yaw:Q / E");
    expect(rows).toContain("Flight mode:M");
    expect(rows).toContain("Reset:Backspace");
    expect(rows).toContain("Camera:C");
    expect(rows).toContain("HUD:H");
    expect(rows).toContain("Camera tilt:[ / ]");
    expect(rows).toContain("Weather:P");
    expect(rows).toContain("Debug overlay:`");
    expect(ds4ControlRows(false).some((row) => row.binding === "✕" && STANDARD_BINDINGS.buttons.arm === 0)).toBe(true);
    expect(keyboardControlRows(true).some((row) => row.binding === "G")).toBe(true);
    expect(ds4ControlRows(true).some((row) => row.action === "RTH")).toBe(true);
  });
});
