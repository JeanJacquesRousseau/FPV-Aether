/** Cloudflare Worker for the /fpv/ static build. The /fpv redirect and map .bin gzip live here. HTML and hashed assets get headers from _headers. */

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

function appendVary(headers, value) {
  const existing = headers.get("Vary");
  if (!existing) {
    headers.set("Vary", value);
    return;
  }
  const tokens = existing.split(",").map((part) => part.trim().toLowerCase());
  if (tokens.includes("*") || tokens.includes(value.toLowerCase())) return;
  headers.set("Vary", `${existing}, ${value}`);
}

function encodingQuality(header, name) {
  if (!header) return 0;
  let named = null;
  let star = null;
  for (const part of header.split(",")) {
    const [rawToken, ...params] = part.trim().split(";");
    const token = rawToken.trim().toLowerCase();
    if (!token) continue;
    let q = 1;
    for (const param of params) {
      const [rawKey, rawValue] = param.trim().split("=");
      if ((rawKey ?? "").trim().toLowerCase() !== "q") continue;
      const parsed = Number(rawValue);
      q = Number.isFinite(parsed) ? parsed : 0;
    }
    if (token === name) named = q;
    if (token === "*") star = q;
  }
  if (named !== null) return named;
  if (star !== null) return star;
  return 0;
}

function wantsGzip(request) {
  return encodingQuality(request.headers.get("Accept-Encoding"), "gzip") > 0;
}

function isMapBinary(pathname) {
  return pathname.startsWith("/fpv/") && pathname.endsWith(".bin");
}

function gzipResponse(response) {
  if (!response.body) return response;
  const headers = new Headers(response.headers);
  headers.set("Content-Encoding", "gzip");
  appendVary(headers, "Accept-Encoding");
  headers.delete("Content-Length");
  const compressed = response.body.pipeThrough(new CompressionStream("gzip"));
  // encodeBody manual stops the runtime from gzipping an already gzipped body.
  return new Response(compressed, {
    status: response.status,
    statusText: response.statusText,
    headers,
    encodeBody: "manual",
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/fpv") {
      const redirect = new URL("/fpv/", url);
      redirect.search = url.search;
      const headers = new Headers({ Location: redirect.toString() });
      applySiteHeaders(headers, "/fpv");
      return new Response(null, { status: 301, headers });
    }

    const asset = await env.ASSETS.fetch(request);
    const headers = new Headers(asset.headers);
    applySiteHeaders(headers, url.pathname);
    if (isMapBinary(url.pathname)) appendVary(headers, "Accept-Encoding");
    const plain = new Response(asset.body, { status: asset.status, statusText: asset.statusText, headers });

    if (!isMapBinary(url.pathname) || request.method !== "GET" || !asset.ok || !wantsGzip(request)) return plain;
    if ((asset.headers.get("Content-Encoding") ?? "").length > 0) return plain;
    return gzipResponse(plain);
  },
};
