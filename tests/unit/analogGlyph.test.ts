import { describe, expect, it } from "vitest";
import { renderAnalogGlyph } from "../../src/ui/osd/analog";

describe("analog glyph outline", () => {
  it("leaves the empty interior of a glyph transparent so the background shows through", () => {
    const image = renderAnalogGlyph("0", 2);
    let interior = 0;
    let outline = 0;
    let white = 0;
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        const i = (y * image.width + x) * 4;
        const alpha = image.data[i + 3] ?? 0;
        const red = image.data[i] ?? 0;
        if (alpha === 0) interior += 1;
        else if (red === 0) outline += 1;
        else white += 1;
      }
    }
    expect(white).toBeGreaterThan(0);
    expect(outline).toBeGreaterThan(0);
    expect(interior).toBeGreaterThan(0);
    let hole = false;
    for (let y = 4; y < image.height - 4 && !hole; y++) {
      for (let x = 4; x < image.width - 4; x++) {
        if ((image.data[(y * image.width + x) * 4 + 3] ?? 0) === 0) {
          hole = true;
          break;
        }
      }
    }
    expect(hole).toBe(true);
    expect(interior).toBeGreaterThan(image.width * image.height * 0.2);
  });
});
