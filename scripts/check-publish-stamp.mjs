import { git, headSubject, readGeneratedSourceSha, shortSha, STAMP_SUBJECT } from "./buildStamp.mjs";

const head = git("rev-parse HEAD");
const subject = headSubject();
if (subject !== STAMP_SUBJECT) {
  console.error(`Publish stamp check failed: HEAD ${shortSha(head)} is not a '${STAMP_SUBJECT}' commit.`);
  process.exit(1);
}

const parent = git("rev-parse HEAD^");
const stamped = readGeneratedSourceSha();
const expected = shortSha(parent);
if (!stamped || stamped !== expected) {
  console.error(
    `Publish stamp check failed: stamped sourceSha ${stamped || "(missing)"} != ${expected} (HEAD ${shortSha(head)} minus the stamp commit).`,
  );
  process.exit(1);
}

const dirty = git("status --porcelain");
if (dirty) {
  console.error(`Publish stamp check failed: working tree is dirty:\n${dirty}`);
  process.exit(1);
}

console.log(`publish stamp ok: sourceSha ${stamped} parent of ${shortSha(head)}`);
