import { existsSync, readFileSync, unlinkSync } from "node:fs";

const registry = "test-results/preview-pids.txt";

function killPid(pid: number): void {
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // The preview already exited.
    }
  }
}

/** Kill only the preview process groups this run started. */
export default async function globalTeardown(): Promise<void> {
  if (!existsSync(registry)) return;
  for (const line of readFileSync(registry, "utf8").split(/\s+/)) {
    const pid = Number(line);
    if (Number.isInteger(pid) && pid > 1) killPid(pid);
  }
  unlinkSync(registry);
}
