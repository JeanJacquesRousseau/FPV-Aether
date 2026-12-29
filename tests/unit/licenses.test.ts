import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const FORBIDDEN = [/CC BY-NC/i, /non-commercial/i, /evaluation only/i, /CC-BY-NC/i];

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) walk(path, files);
    else files.push(path);
  }
  return files;
}

describe("asset licenses", () => {
  it("ships only commercial-use open data and rejects a CC BY-NC fixture", () => {
    const manifests = walk(join(root, "public/maps")).filter((path) => path.endsWith("manifest.json"));
    expect(manifests.length).toBeGreaterThan(0);
    for (const path of manifests) {
      const manifest = JSON.parse(readFileSync(path, "utf8")) as {
        datasets: Array<{ license: string; commercialUse: boolean; attribution: string }>;
      };
      for (const dataset of manifest.datasets) {
        expect(dataset.commercialUse).toBe(true);
        expect(dataset.license.length).toBeGreaterThan(0);
        expect(dataset.attribution.length).toBeGreaterThan(0);
        for (const pattern of FORBIDDEN) expect(dataset.license).not.toMatch(pattern);
      }
    }

    const fixture = { license: "CC BY-NC 4.0", commercialUse: false };
    expect(fixture.commercialUse).toBe(false);
    expect(FORBIDDEN.some((pattern) => pattern.test(fixture.license))).toBe(true);
  });
});
