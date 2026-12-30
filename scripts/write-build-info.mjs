import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outFile = join(root, "src", "buildInfo.generated.ts");

const ENV_KEYS = [
  "GROK_GIT_COMMIT",
  "GROK_COMMIT_SHA",
  "GROK_COMMIT",
  "VERCEL_GIT_COMMIT_SHA",
  "CI_COMMIT_SHA",
  "GITHUB_SHA",
  "COMMIT_SHA",
  "SOURCE_VERSION",
];

function shortSha(value) {
  const trimmed = String(value ?? "").trim();
  if (!/^[0-9a-f]{7,40}$/i.test(trimmed)) return "";
  return trimmed.slice(0, 7).toLowerCase();
}

function fromEnv() {
  for (const key of ENV_KEYS) {
    const sha = shortSha(process.env[key]);
    if (sha) return sha;
  }
  return "";
}

function fromGit() {
  try {
    return shortSha(execSync("git rev-parse --short HEAD", { encoding: "utf8", cwd: root }));
  } catch {
    return "";
  }
}

function fromGenerated() {
  try {
    const text = readFileSync(outFile, "utf8");
    const match = text.match(/BUILD_SHA = "([^"]+)"/);
    const value = match?.[1] ?? "";
    if (value && value !== "dev") return value;
  } catch {
    // No generated file yet.
  }
  return "";
}

function fallbackLabel() {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const day = new Date().toISOString().slice(0, 10);
  return `${pkg.version}+${day}`;
}

const sha = fromEnv() || fromGit() || fromGenerated() || fallbackLabel();
writeFileSync(outFile, `/** Written by scripts/write-build-info.mjs. Do not edit by hand. */\nexport const BUILD_SHA = ${JSON.stringify(sha)};\n`);
writeFileSync(
  join(root, "public", "version.json"),
  `${JSON.stringify({ sha, buildTime: new Date().toISOString(), mode: "production" }, null, 2)}\n`,
);
console.log(`build sha ${sha}`);
