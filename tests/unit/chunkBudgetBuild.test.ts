import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const BUILD_TIMEOUT_MS = 60_000;

function distSnapshot(root: string): Record<string, string> | null {
  const dist = join(root, "dist");
  if (!existsSync(dist)) return null;
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const stat = statSync(path);
      if (stat.isDirectory()) {
        walk(path);
        continue;
      }
      files[path.slice(dist.length + 1)] = createHash("sha256").update(readFileSync(path)).digest("hex");
    }
  };
  walk(dist);
  return files;
}

describe("chunk budget build", () => {
  it("fails the production build when a chunk exceeds its budget", () => {
    const before = distSnapshot(process.cwd());
    const outDir = mkdtempSync(join(tmpdir(), "aether-chunk-budget-"));
    try {
      const result = spawnSync("npx", ["vite", "build", "--outDir", outDir, "--emptyOutDir"], {
        cwd: process.cwd(),
        encoding: "utf8",
        timeout: BUILD_TIMEOUT_MS,
        env: { ...process.env, AETHER_FORCE_CHUNK_BUDGET_KB: "1" },
      });
      const output = `${result.stdout}\n${result.stderr}`;
      expect(result.error).toBeUndefined();
      expect(result.status).not.toBe(0);
      expect(output).toContain("Chunk budget exceeded");
      expect(distSnapshot(process.cwd())).toEqual(before);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  it("leaves dist untouched after the negative budget build", () => {
    const before = distSnapshot(process.cwd());
    const outDir = mkdtempSync(join(tmpdir(), "aether-chunk-budget-dist-"));
    try {
      spawnSync("npx", ["vite", "build", "--outDir", outDir, "--emptyOutDir"], {
        cwd: process.cwd(),
        encoding: "utf8",
        timeout: BUILD_TIMEOUT_MS,
        env: { ...process.env, AETHER_FORCE_CHUNK_BUDGET_KB: "1" },
      });
      expect(distSnapshot(process.cwd())).toEqual(before);
      if (before) {
        expect(existsSync(join(process.cwd(), "dist", "index.html"))).toBe(true);
      }
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
