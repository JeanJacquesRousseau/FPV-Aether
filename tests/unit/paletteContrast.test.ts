import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function channel(value: number): number {
  const scaled = value / 255;
  return scaled <= 0.04045 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const red = channel((value >> 16) & 255);
  const green = channel((value >> 8) & 255);
  const blue = channel(value & 255);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string): number {
  const lighter = Math.max(luminance(foreground), luminance(background));
  const darker = Math.min(luminance(foreground), luminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

function cssVariables(): Record<string, string> {
  const css = readFileSync(new URL("../../src/styles.css", import.meta.url), "utf8");
  const block = css.match(/:root\s*\{([^}]+)\}/)?.[1] ?? "";
  const vars: Record<string, string> = {};
  for (const match of block.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})/g)) {
    vars[match[1] ?? ""] = match[2] ?? "";
  }
  return vars;
}

describe("oscilloscope palette contrast", () => {
  const vars = cssVariables();
  const backgrounds = ["bg", "chrome", "surface", "raised"] as const;
  const textColors = ["text", "muted", "accent", "accent-core", "warn", "danger"] as const;

  it("defines the davidpatry.com dark palette", () => {
    expect(vars.bg).toBe("#262626");
    expect(vars.chrome).toBe("#1f1f1f");
    expect(vars.surface).toBe("#2e2e2e");
    expect(vars.raised).toBe("#333333");
    expect(vars.divider).toBe("#454545");
    expect(vars.border).toBe("#767676");
    expect(vars.text).toBe("#f2f2f2");
    expect(vars.muted).toBe("#c4c4c4");
    expect(vars.accent).toBe("#39ff7a");
    expect(vars["accent-core"]).toBe("#d8ffe4");
    expect(vars.warn).toBe("#ff9f43");
    expect(vars.danger).toBe("#ff8a80");
  });

  it("keeps text at WCAG AA and focus rings at 3:1", () => {
    for (const background of backgrounds) {
      for (const color of textColors) {
        const ratio = contrast(vars[color] ?? "", vars[background] ?? "");
        expect(ratio, `${color} on ${background}`).toBeGreaterThanOrEqual(4.5);
      }
      const focus = contrast(vars.accent ?? "", vars[background] ?? "");
      expect(focus, `focus on ${background}`).toBeGreaterThanOrEqual(3);
    }
  });
});
