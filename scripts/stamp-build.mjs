import { writeFileSync } from "node:fs";
import { generatedFile, generatedSource, git, shortSha } from "./buildStamp.mjs";

const dirty = git("status --porcelain");
if (dirty) {
  console.error(`stamp build refused: working tree is dirty:\n${dirty}`);
  process.exit(1);
}

const sourceSha = shortSha(git("rev-parse HEAD"));
if (!sourceSha) {
  console.error("stamp build refused: git rev-parse HEAD did not return a commit");
  process.exit(1);
}

writeFileSync(generatedFile, generatedSource(sourceSha));
git("add src/buildInfo.generated.ts");
git(`commit -m ${JSON.stringify("stamp build")}`);
console.log(`stamp build: sourceSha ${sourceSha}`);
