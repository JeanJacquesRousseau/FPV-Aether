import { spawnSync } from "node:child_process";

/** One Cloudflare asset build for the Vitest files that read dist-cf. */
export default function buildCf(): void {
  const result = spawnSync("npm", ["run", "build:cf"], {
    cwd: process.cwd(),
    encoding: "utf8",
    timeout: 90_000,
  });
  const output = `${result.stdout}\n${result.stderr}`;
  if (result.error) {
    throw new Error(`build:cf failed to start: ${result.error.message}\n${output}`);
  }
  if (result.status !== 0) {
    throw new Error(`build:cf exited ${result.status}\n${output}`);
  }
}
