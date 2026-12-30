/** Normalise a deploy base to a leading and trailing slash. Empty values become `/`. */
export function normalizeBase(raw: string | undefined | null): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed === "/") return "/";
  const withLead = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLead.endsWith("/") ? withLead : `${withLead}/`;
}

export function appBaseUrl(): string {
  const envBase =
    typeof import.meta !== "undefined" && import.meta.env && typeof import.meta.env.BASE_URL === "string"
      ? import.meta.env.BASE_URL
      : "/";
  return normalizeBase(envBase);
}

function isExternalUrl(path: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(path);
}

/**
 * Resolve a root-absolute or relative app path against `import.meta.env.BASE_URL`.
 * External http(s), blob, data, and protocol-relative URLs are returned unchanged.
 * Paths that already include the current base are not prefixed twice.
 */
function absolutize(path: string): string {
  // Match the previous loaders: resolve against the current page so node tests
  // that stub fetch with `new URL(url)` still receive an absolute URL.
  const href =
    typeof location !== "undefined" && location.href ? location.href : "http://localhost/";
  return new URL(path, href).toString();
}

export function assetUrl(path: string, base: string = appBaseUrl()): string {
  if (!path) return absolutize(normalizeBase(base));
  if (isExternalUrl(path)) return path;
  const normalized = normalizeBase(base);
  if (normalized !== "/") {
    const prefix = normalized.slice(0, -1);
    if (path === prefix || path.startsWith(normalized)) return absolutize(path);
  }
  const suffix = path.startsWith("/") ? path.slice(1) : path;
  return absolutize(`${normalized}${suffix}`);
}

const APP_ROOT_URL_RE =
  /(^|["'`\s(=]|url\()(\/(?!\/)(?:assets|maps|models|data|fonts|draco|basis|brand|favicon\.svg|favicon\.ico|version\.json)(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*)?)/g;

/** Prefix root-absolute app URLs in built HTML, JS, CSS, or JSON when base is not `/`. */
export function prefixRootAbsoluteUrls(content: string, base: string): string {
  const normalized = normalizeBase(base);
  if (normalized === "/") return content;
  const prefix = normalized.slice(0, -1);
  return content.replace(APP_ROOT_URL_RE, (full, lead: string, url: string) => {
    if (url === prefix || url.startsWith(normalized)) return full;
    return `${lead}${prefix}${url}`;
  });
}
