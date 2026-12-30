import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const BUILD_TIMEOUT_MS = 90_000;
const SCAN_EXT = /\.(html|js|css|json)$/i;

interface Hit {
  file: string;
  url: string;
}

function walk(dir: string, files: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, files);
    else files.push(path);
  }
  return files;
}

function collectRootAbsoluteUrls(content: string): string[] {
  const found = new Set<string>();
  const patterns = [
    /["'`](\/(?!\/)[^"'`]*)["'`]/g,
    /\b(?:href|src)=["'](\/(?!\/)[^"']*)["']/g,
    /url\(\s*["']?(\/(?!\/)[^"')]+)["']?\s*\)/g,
  ];
  for (const pattern of patterns) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(content))) {
      const url = match[1] ?? "";
      if (!/^\/[A-Za-z0-9._~-]+/.test(url)) continue;
      if (url.startsWith("/fpv/") || url === "/fpv") continue;
      if (/^https?:/i.test(url)) continue;
      found.add(url);
    }
  }
  return [...found];
}

describe("base path build", () => {
  it("emits no root-absolute URLs outside /fpv/ when AETHER_BASE=/fpv/", () => {
    const outDir = mkdtempSync(join(tmpdir(), "aether-base-path-"));
    try {
      const result = spawnSync("npx", ["vite", "build", "--outDir", outDir, "--emptyOutDir"], {
        cwd: process.cwd(),
        encoding: "utf8",
        timeout: BUILD_TIMEOUT_MS,
        env: { ...process.env, AETHER_BASE: "/fpv/" },
      });
      const output = `${result.stdout}\n${result.stderr}`;
      expect(result.error, output).toBeUndefined();
      expect(result.status, output).toBe(0);

      const hits: Hit[] = [];
      for (const file of walk(outDir)) {
        if (!SCAN_EXT.test(file)) continue;
        const content = readFileSync(file, "utf8");
        for (const url of collectRootAbsoluteUrls(content)) {
          hits.push({ file: file.slice(outDir.length + 1), url });
        }
      }
      expect(hits, hits.map((hit) => `${hit.file}: ${hit.url}`).join("\n")).toEqual([]);

      const html = readFileSync(join(outDir, "index.html"), "utf8");
      expect(html).toContain("/fpv/");
      expect(html).toMatch(/\/fpv\/favicon\.(svg|ico)/);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
