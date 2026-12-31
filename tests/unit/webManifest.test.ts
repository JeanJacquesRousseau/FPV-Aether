import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("web app manifest", () => {
  it("names the app Aether FPV and keeps start_url relative to the base", () => {
    const manifest = JSON.parse(readFileSync(new URL("../../public/manifest.webmanifest", import.meta.url), "utf8")) as {
      name: string;
      short_name: string;
      start_url: string;
      scope: string;
      theme_color: string;
      background_color: string;
    };
    expect(manifest.name).toBe("Aether FPV");
    expect(manifest.short_name).toBe("Aether FPV");
    expect(manifest.start_url).toBe("./");
    expect(manifest.scope).toBe("./");
    expect(manifest.theme_color).toBe("#1f1f1f");
    expect(manifest.background_color).toBe("#262626");
    const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
    expect(html).toContain("<title>Aether FPV</title>");
    expect(html).toContain('href="%BASE_URL%manifest.webmanifest"');
    expect(html).toContain('name="theme-color" content="#1f1f1f"');
  });
});
