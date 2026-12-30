import { describe, expect, it } from "vitest";
import { assetUrl, normalizeBase, prefixRootAbsoluteUrls } from "../../src/assetUrl";

describe("normalizeBase", () => {
  it("defaults empty values to /", () => {
    expect(normalizeBase(undefined)).toBe("/");
    expect(normalizeBase("")).toBe("/");
    expect(normalizeBase(" / ")).toBe("/");
  });

  it("adds a leading and trailing slash", () => {
    expect(normalizeBase("fpv")).toBe("/fpv/");
    expect(normalizeBase("/fpv")).toBe("/fpv/");
    expect(normalizeBase("fpv/")).toBe("/fpv/");
    expect(normalizeBase("/fpv/")).toBe("/fpv/");
  });
});

describe("assetUrl", () => {
  it("keeps root hosting paths on the current origin", () => {
    expect(assetUrl("/maps/puerto-plata/manifest.json", "/")).toBe("http://localhost/maps/puerto-plata/manifest.json");
    expect(assetUrl("/version.json", "/")).toBe("http://localhost/version.json");
    expect(assetUrl("/data/aircraft.json", "/")).toBe("http://localhost/data/aircraft.json");
  });

  it("prefixes paths when the app is hosted under /fpv/", () => {
    expect(assetUrl("/maps/puerto-plata/terrain.bin", "/fpv/")).toBe(
      "http://localhost/fpv/maps/puerto-plata/terrain.bin",
    );
    expect(assetUrl("/version.json", "/fpv/")).toBe("http://localhost/fpv/version.json");
    expect(assetUrl("/assets/index.js", "/fpv")).toBe("http://localhost/fpv/assets/index.js");
    expect(assetUrl("maps/cabarete/manifest.json", "/fpv/")).toBe("http://localhost/fpv/maps/cabarete/manifest.json");
  });

  it("does not prefix external URLs or already-prefixed paths", () => {
    expect(assetUrl("https://tile.googleapis.com/v1/3dtiles/root.json", "/fpv/")).toBe(
      "https://tile.googleapis.com/v1/3dtiles/root.json",
    );
    expect(assetUrl("/fpv/maps/puerto-plata/manifest.json", "/fpv/")).toBe(
      "http://localhost/fpv/maps/puerto-plata/manifest.json",
    );
  });
});

describe("prefixRootAbsoluteUrls", () => {
  it("leaves root builds unchanged", () => {
    const html = `<link rel="icon" href="/favicon.svg"><script src="/assets/index.js"></script>`;
    expect(prefixRootAbsoluteUrls(html, "/")).toBe(html);
  });

  it("prefixes built root-absolute URLs and leaves https URLs alone", () => {
    const source = [
      `<link href="/favicon.svg">`,
      `fetch("/maps/puerto-plata/manifest.json")`,
      `url("/fonts/Barlow-Medium.ttf")`,
      `"https://www.openstreetmap.org/copyright"`,
    ].join("\n");
    const rewritten = prefixRootAbsoluteUrls(source, "/fpv/");
    expect(rewritten).toContain(`href="/fpv/favicon.svg"`);
    expect(rewritten).toContain(`fetch("/fpv/maps/puerto-plata/manifest.json")`);
    expect(rewritten).toContain(`url("/fpv/fonts/Barlow-Medium.ttf")`);
    expect(rewritten).toContain(`"https://www.openstreetmap.org/copyright"`);
    expect(rewritten).not.toContain(`"/maps/`);
  });

  it("does not rewrite third-party path fragments", () => {
    const source = `url.includes("v1/3dtiles/root.json")`;
    expect(prefixRootAbsoluteUrls(`"/v1/3dtiles/root.json"`, "/fpv/")).toBe(`"/v1/3dtiles/root.json"`);
    expect(prefixRootAbsoluteUrls(`"/maps/cabarete/manifest.json"`, "/fpv/")).toBe(`"/fpv/maps/cabarete/manifest.json"`);
    expect(prefixRootAbsoluteUrls(source, "/fpv/")).toBe(source);
  });
});
