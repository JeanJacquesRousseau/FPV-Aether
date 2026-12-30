import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outRoot = join(root, "dist-cf");
const outDir = join(outRoot, "fpv");

rmSync(outRoot, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const build = spawnSync("npm", ["run", "build", "--", "--outDir", outDir, "--emptyOutDir"], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, AETHER_BASE: "/fpv/" },
});
if (build.status !== 0) {
  process.exit(build.status ?? 1);
}

// _headers and _redirects would be downloadable assets. The Worker applies those rules instead.
writeFileSync(join(outRoot, ".assetsignore"), "_headers\n_redirects\n");
console.log(`build:cf wrote ${outDir}`);
