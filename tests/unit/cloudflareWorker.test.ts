import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import worker from "../../worker/aether-fpv.js";

const root = process.cwd();

function assetResponse(body: Uint8Array, type = "application/octet-stream"): Response {
  return new Response(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer, {
    status: 200,
    headers: { "content-type": type, "content-length": String(body.byteLength) },
  });
}

describe("Cloudflare map binary compression", () => {
  it("gzips a map .bin when the client accepts gzip", async () => {
    const raw = new TextEncoder().encode("terrain-bytes-".repeat(200));
    const response = await worker.fetch(
      new Request("https://davidpatry.com/fpv/maps/puerto-plata/terrain.bin", {
        headers: { "Accept-Encoding": "gzip, deflate" },
      }),
      { ASSETS: { fetch: async () => assetResponse(raw) } },
    );
    expect(response.headers.get("Content-Encoding")).toBe("gzip");
    expect(response.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(response.headers.get("Vary")).toBe("Accept-Encoding");
    const compressed = new Uint8Array(await response.arrayBuffer());
    expect(compressed.byteLength).toBeLessThan(raw.byteLength);
    expect(gunzipSync(compressed)).toEqual(Buffer.from(raw));
  });

  it("leaves a map .bin uncompressed when gzip is not accepted", async () => {
    const raw = new Uint8Array([1, 2, 3, 4]);
    const response = await worker.fetch(new Request("https://davidpatry.com/fpv/maps/puerto-plata/terrain.bin"), {
      ASSETS: { fetch: async () => assetResponse(raw) },
    });
    expect(response.headers.get("Content-Encoding")).toBeNull();
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(raw);
  });

  it("redirects /fpv to /fpv/ and sets the frame headers", async () => {
    const redirect = await worker.fetch(new Request("https://davidpatry.com/fpv"), {
      ASSETS: { fetch: async () => new Response("no") },
    });
    expect(redirect.status).toBe(301);
    expect(redirect.headers.get("Location")).toBe("https://davidpatry.com/fpv/");

    const page = await worker.fetch(new Request("https://davidpatry.com/fpv/"), {
      ASSETS: { fetch: async () => new Response("<html></html>", { headers: { "content-type": "text/html" } }) },
    });
    expect(page.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
    expect(page.headers.get("Cache-Control")).toBe("no-cache");
  });

  it("keeps _headers and _redirects out of the Cloudflare asset upload", () => {
    const result = spawnSync("npm", ["run", "build:cf"], {
      cwd: root,
      encoding: "utf8",
      timeout: 90_000,
    });
    const output = `${result.stdout}\n${result.stderr}`;
    expect(result.error, output).toBeUndefined();
    expect(result.status, output).toBe(0);
    expect(existsSync(join(root, "dist-cf/_headers"))).toBe(false);
    expect(existsSync(join(root, "dist-cf/_redirects"))).toBe(false);
    expect(readFileSync(join(root, "dist-cf/.assetsignore"), "utf8")).toContain("_headers");
    const wrangler = readFileSync(join(root, "wrangler.jsonc"), "utf8");
    expect(wrangler).toContain('"run_worker_first": true');
    expect(wrangler).toContain('"main": "worker/aether-fpv.js"');
  }, 90_000);
});
