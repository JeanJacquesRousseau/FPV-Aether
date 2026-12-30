import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { unstable_dev, type Unstable_DevWorker } from "wrangler";

const root = process.cwd();
const terrainPath = "/fpv/maps/puerto-plata/terrain.bin";

describe("Cloudflare Worker under workerd", () => {
  let worker: Unstable_DevWorker;

  beforeAll(async () => {
    const build = spawnSync("npm", ["run", "build:cf"], {
      cwd: root,
      encoding: "utf8",
      timeout: 90_000,
    });
    const output = `${build.stdout}\n${build.stderr}`;
    expect(build.status, output).toBe(0);

    worker = await unstable_dev(join(root, "worker/aether-fpv.js"), {
      config: join(root, "wrangler.jsonc"),
      local: true,
      logLevel: "error",
      experimental: { disableExperimentalWarning: true },
    });
  }, 120_000);

  afterAll(async () => {
    await worker?.stop();
  });

  it("serves terrain.bin so one gzip decode restores the original magic and length", async () => {
    const original = readFileSync(join(root, "dist-cf/fpv/maps/puerto-plata/terrain.bin"));
    expect(original.subarray(0, 4).toString("ascii")).toBe("AETH");

    const response = await worker.fetch(`https://davidpatry.com${terrainPath}`, {
      headers: { "Accept-Encoding": "gzip" },
    });
    expect(response.ok).toBe(true);
    expect(response.headers.get("Content-Encoding")).toBe("gzip");
    expect(response.headers.get("Vary")?.toLowerCase()).toContain("accept-encoding");
    expect(response.headers.get("Content-Length")).toBeNull();

    const compressed = Buffer.from(await response.arrayBuffer());
    // A double-gzipped body is still gzip after one decode, so magic and length fail.
    const decoded = compressed.subarray(0, 2).equals(Buffer.from([0x1f, 0x8b]))
      ? gunzipSync(compressed)
      : compressed;
    expect(decoded.subarray(0, 4).toString("ascii")).toBe("AETH");
    expect(decoded.byteLength).toBe(original.byteLength);
    expect(decoded.equals(original)).toBe(true);
  });

  it("applies frame headers to the static /fpv/ page and hides _headers", async () => {
    const page = await worker.fetch("https://davidpatry.com/fpv/");
    expect(page.ok).toBe(true);
    expect(page.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(page.headers.get("Content-Security-Policy")).toBe("frame-ancestors 'self'");
    expect(page.headers.get("Cache-Control")).toBe("no-cache");

    const headersFile = await worker.fetch("https://davidpatry.com/_headers");
    expect(headersFile.status).toBe(404);

    const redirect = await worker.fetch("https://davidpatry.com/fpv", { redirect: "manual" });
    expect(redirect.status).toBe(301);
    expect(redirect.headers.get("Location")).toMatch(/\/fpv\/$/);
    expect(redirect.headers.get("Cache-Control")).toBe("no-cache");
    expect(redirect.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
  });
});
