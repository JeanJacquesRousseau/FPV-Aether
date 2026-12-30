import { execSync } from "node:child_process";
import { existsSync, readFileSync, unlinkSync } from "node:fs";

const registry = "test-results/preview-pids.txt";
const previewPorts = [4173, 4179, 4181, 4187, 5273, 5295];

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

/** Kill preview servers that a failed or interrupted Playwright run left behind. */
export default async function globalTeardown(): Promise<void> {
  if (existsSync(registry)) {
    for (const line of readFileSync(registry, "utf8").split(/\s+/)) {
      const pid = Number(line);
      if (Number.isInteger(pid) && pid > 1) killPid(pid);
    }
    unlinkSync(registry);
  }
  for (const port of previewPorts) {
    try {
      const listed = execSync(`lsof -t -iTCP:${port} -sTCP:LISTEN`, { encoding: "utf8" }).trim();
      for (const pidText of listed.split(/\s+/)) {
        const pid = Number(pidText);
        if (Number.isInteger(pid) && pid > 1) killPid(pid);
      }
    } catch {
      // Nothing is listening on this port.
    }
  }
}
