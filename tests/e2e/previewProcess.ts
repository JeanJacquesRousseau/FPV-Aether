import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";

const registry = "test-results/preview-pids.txt";

/** Start a preview in its own process group so teardown can kill npx and the Vite child together. */
export function startPreview(args: string[]): ChildProcess {
  mkdirSync("test-results", { recursive: true });
  const child = spawn("npx", args, {
    cwd: process.cwd(),
    stdio: "pipe",
    detached: true,
  });
  if (child.pid) appendFileSync(registry, `${child.pid}\n`);
  return child;
}

export function stopPreview(child: ChildProcess | null | undefined): void {
  if (!child?.pid) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
}
