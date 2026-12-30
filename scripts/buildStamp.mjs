import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const generatedFile = join(root, "src", "buildInfo.generated.ts");
export const STAMP_SUBJECT = "stamp build";

export const ENV_KEYS = [
  "GROK_GIT_COMMIT",
  "GROK_COMMIT_SHA",
  "GROK_COMMIT",
  "VERCEL_GIT_COMMIT_SHA",
  "CI_COMMIT_SHA",
  "GITHUB_SHA",
  "COMMIT_SHA",
  "SOURCE_VERSION",
];

export function shortSha(value) {
  const trimmed = String(value ?? "").trim();
  if (!/^[0-9a-f]{7,40}$/i.test(trimmed)) return "";
  return trimmed.slice(0, 7).toLowerCase();
}

export function git(args) {
  return execSync(`git ${args}`, { encoding: "utf8", cwd: root }).trim();
}

export function fromEnv(env = process.env) {
  for (const key of ENV_KEYS) {
    const sha = shortSha(env[key]);
    if (sha) return sha;
  }
  return "";
}

export function readGeneratedSourceSha() {
  try {
    const text = readFileSync(generatedFile, "utf8");
    const source = text.match(/SOURCE_SHA = "([^"]+)"/)?.[1] ?? "";
    const build = text.match(/BUILD_SHA = "([^"]+)"/)?.[1] ?? "";
    const value = source || build;
    if (value && value !== "dev") return shortSha(value) || value;
  } catch {
    // No generated file yet.
  }
  return "";
}

export function headSubject() {
  try {
    return git("log -1 --pretty=%s");
  } catch {
    return "";
  }
}

/** Commit whose code is being published. A stamp commit publishes its parent. */
export function sourceShaFromGit() {
  try {
    const head = git("rev-parse HEAD");
    if (headSubject() === STAMP_SUBJECT) return shortSha(git("rev-parse HEAD^"));
    return shortSha(head);
  } catch {
    return "";
  }
}

export function generatedSource(sourceSha) {
  return [
    "/** Written by scripts/write-build-info.mjs. Do not edit by hand. */",
    `export const BUILD_SHA = ${JSON.stringify(sourceSha)};`,
    `export const SOURCE_SHA = ${JSON.stringify(sourceSha)};`,
    "",
  ].join("\n");
}
