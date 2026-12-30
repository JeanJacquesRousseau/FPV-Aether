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

// _headers is parsed by Workers static assets and is not a downloadable file.
// The Worker still owns the /fpv redirect, so _redirects stays out of the upload.
writeFileSync(
  join(outRoot, "_headers"),
  `/*
  Content-Security-Policy: frame-ancestors 'self'
  X-Frame-Options: SAMEORIGIN

/fpv
  Cache-Control: no-cache

/fpv/
  Cache-Control: no-cache

/fpv/index.html
  Cache-Control: no-cache

/fpv/version.json
  Cache-Control: no-cache

/fpv/assets/*
  Cache-Control: public, max-age=31536000, immutable
`,
);
writeFileSync(join(outRoot, ".assetsignore"), "_redirects\n");
console.log(`build:cf wrote ${outDir}`);
