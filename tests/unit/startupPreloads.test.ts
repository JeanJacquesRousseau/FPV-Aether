import { describe, expect, it } from "vitest";
import { STARTUP_PRELOADS, resolveStartupHref, startupPreloadTags } from "../../src/preload/startupAssets";

describe("startup preloads", () => {
  it("covers the first-flight map bins, spawn textures, and OSD fonts", () => {
    const paths = STARTUP_PRELOADS.map((item) => item.path);
    expect(paths).toContain("maps/puerto-plata/terrain.bin");
    expect(paths).toContain("maps/puerto-plata/surface-material.bin");
    expect(paths).toContain("maps/puerto-plata/textures/asphalt_03.webp");
    expect(paths).toContain("fonts/Barlow-Medium.ttf");
    expect(paths.some((path) => path.includes("beige_wall"))).toBe(false);
    expect(paths.some((path) => path.includes("montreal") || path.includes("cabarete"))).toBe(false);
  });

  it("uses a hashed manifest file when one exists and keeps the deploy base", () => {
    const manifest = { "fonts/Barlow-Medium.ttf": { file: "assets/Barlow-Medium-abc.ttf" } };
    expect(resolveStartupHref("fonts/Barlow-Medium.ttf", "/fpv/", manifest)).toBe("/fpv/assets/Barlow-Medium-abc.ttf");
    expect(resolveStartupHref("maps/puerto-plata/terrain.bin", "/fpv/", manifest)).toBe("/fpv/maps/puerto-plata/terrain.bin");
    const tags = startupPreloadTags("/", null);
    expect(tags).toContain('as="font"');
    expect(tags).toContain("crossorigin");
    expect(tags).toContain('href="/maps/puerto-plata/terrain.bin"');
  });
});
