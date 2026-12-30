/** Cloudflare Worker for the /fpv/ static build. Headers and the /fpv redirect live here so _headers and _redirects are not public assets. */

const IMMUTABLE = "public, max-age=31536000, immutable";
const NO_CACHE = "no-cache";

function applySiteHeaders(headers, pathname) {
  headers.set("Content-Security-Policy", "frame-ancestors 'self'");
  headers.set("X-Frame-Options", "SAMEORIGIN");
  if (pathname === "/fpv" || pathname === "/fpv/" || pathname === "/fpv/index.html" || pathname === "/fpv/version.json") {
    headers.set("Cache-Control", NO_CACHE);
  } else if (pathname.startsWith("/fpv/assets/")) {
    headers.set("Cache-Control", IMMUTABLE);
  }
}

function wantsGzip(request) {
  return /\bgzip\b/i.test(request.headers.get("Accept-Encoding") ?? "");
}

async function gzipResponse(response) {
  if (!response.body) return response;
  const headers = new Headers(response.headers);
  headers.set("Content-Encoding", "gzip");
  headers.set("Vary", "Accept-Encoding");
  headers.delete("Content-Length");
  const compressed = response.body.pipeThrough(new CompressionStream("gzip"));
  return new Response(compressed, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/fpv") {
      const redirect = new URL("/fpv/", url);
      redirect.search = url.search;
      return Response.redirect(redirect, 301);
    }

    const asset = await env.ASSETS.fetch(request);
    const headers = new Headers(asset.headers);
    applySiteHeaders(headers, url.pathname);
    const plain = new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });

    const isMapBinary = url.pathname.startsWith("/fpv/") && url.pathname.endsWith(".bin");
    if (!isMapBinary || request.method !== "GET" || !asset.ok || !wantsGzip(request)) return plain;
    if ((asset.headers.get("Content-Encoding") ?? "").length > 0) return plain;
    return gzipResponse(plain);
  },
};
