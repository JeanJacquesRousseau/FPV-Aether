import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  fromEnv,
  generatedSource,
  readGeneratedSourceSha,
  root,
  sourceShaFromGit,
} from "./buildStamp.mjs";

function fallbackLabel() {
  return readGeneratedSourceSha();
}

// Host builds often have no git metadata. Prefer an injected commit, then git,
// then the committed stamp. A stamp commit publishes its parent as sourceSha.
const sha = fromEnv() || sourceShaFromGit() || fallbackLabel();
if (!sha) {
  throw new Error("No build sha: set a commit env var, run inside git, or commit src/buildInfo.generated.ts");
}

writeFileSync(join(root, "src", "buildInfo.generated.ts"), generatedSource(sha));
writeFileSync(
  join(root, "public", "version.json"),
  `${JSON.stringify({ sha, sourceSha: sha, buildTime: new Date().toISOString(), mode: "production" }, null, 2)}\n`,
);
console.log(`build sha ${sha}`);
