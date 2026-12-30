import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { generatedFile, root } from "./buildStamp.mjs";

// Test and local builds rewrite the tracked stamp. Put the committed file back
// so a build does not dirty the working tree. The bundle already captured the sha.
try {
  const committed = execSync("git show HEAD:src/buildInfo.generated.ts", { encoding: "utf8", cwd: root });
  writeFileSync(generatedFile, committed);
} catch {
  // Host builds without git keep the file write-build-info just wrote.
}
