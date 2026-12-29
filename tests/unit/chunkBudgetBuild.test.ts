import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("chunk budget build", () => {
  it("fails the production build when a chunk exceeds its budget", () => {
    const result = spawnSync("npx", ["vite", "build"], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: { ...process.env, AETHER_FORCE_CHUNK_BUDGET_KB: "1" },
    });
    const output = `${result.stdout}\n${result.stderr}`;
    expect(result.status).not.toBe(0);
    expect(output).toContain("Chunk budget exceeded");
  });
});
