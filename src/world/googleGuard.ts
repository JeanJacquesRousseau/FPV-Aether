import type { LocationDefinition } from "../data/locationsCatalog";
import { GOOGLE_MESSAGES, googleSupported } from "./googleMessages";

export { GOOGLE_MESSAGES, googleSupported };

/**
 * Google Photorealistic 3D Tiles guard.
 *
 * Hard rule: no charges to the owner's credit card, ever. The Google Cloud
 * project stays on the free trial and its credits. Spend beyond those credits
 * is forbidden. Keep the Cloud quota of 30 "3D Tiles root requests" per day
 * and this in-app guard (30/day, 1,000/month, 5/minute). Never upgrade to a
 * paid billing account, and never suggest doing so. If the credits or the
 * trial end, this layer stays off and the app remains fully usable on open data.
 */
export const GOOGLE_GUARD_CONFIG = {
  storageKey: "aether.google3d.usage.v1",
  lockName: "aether.google3d.usage",
  timeZone: "America/Los_Angeles",
  maxRootRequestsPerDay: 30,
  maxRootRequestsPerMonth: 1000,
  maxRootRequestsPerMinute: 5,
  minuteWindowMs: 60_000,
  sessionLifetimeMs: 3 * 60 * 60 * 1000,
  rootTimeoutMs: 10_000,
  autoRefreshToken: false,
  enabledByDefault: false,
} as const;

export interface GoogleUsageRecord {
  version: 1;
  day: string;
  dayCount: number;
  month: string;
  monthCount: number;
  recent: number[];
}

export type GoogleFallbackReason =
  | "missing-key"
  | "unsupported-location"
  | "daily-limit"
  | "monthly-limit"
  | "minute-limit"
  | "quota-exceeded"
  | "load-error"
  | "storage-unavailable"
  | "session-expired";

export interface GoogleFallback {
  active: "open";
  reason: GoogleFallbackReason;
  message: string;
}

export interface GoogleSession {
  readonly root: unknown;
  readonly sessionToken: string;
  readonly startedAtMs: number;
  readonly expiresAtMs: number;
}

export type GoogleSessionResult =
  | { ok: true; session: GoogleSession; reused: boolean }
  | { ok: false; fallback: GoogleFallback };

export interface GoogleGuardStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface GoogleGuardDeps {
  storage: () => GoogleGuardStorage | null;
  lock: (<T>(name: string, fn: () => T | Promise<T>) => Promise<T>) | null;
  fetch: typeof fetch;
  now: () => number;
}

export function pacificDayMonth(nowMs: number): { day: string; month: string } {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: GOOGLE_GUARD_CONFIG.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
  return { day, month: day.slice(0, 7) };
}

function emptyRecord(nowMs: number): GoogleUsageRecord {
  const { day, month } = pacificDayMonth(nowMs);
  return { version: 1, day, dayCount: 0, month, monthCount: 0, recent: [] };
}

function parseRecord(raw: string | null, nowMs: number): GoogleUsageRecord | null {
  if (raw === null) return emptyRecord(nowMs);
  try {
    const parsed = JSON.parse(raw) as Partial<GoogleUsageRecord>;
    if (
      parsed.version !== 1 ||
      typeof parsed.day !== "string" ||
      typeof parsed.month !== "string" ||
      typeof parsed.dayCount !== "number" ||
      typeof parsed.monthCount !== "number" ||
      !Array.isArray(parsed.recent)
    ) {
      return null;
    }
    return {
      version: 1,
      day: parsed.day,
      dayCount: parsed.dayCount,
      month: parsed.month,
      monthCount: parsed.monthCount,
      recent: parsed.recent.filter((value) => typeof value === "number"),
    };
  } catch {
    return null;
  }
}

function rollRecord(record: GoogleUsageRecord, nowMs: number): GoogleUsageRecord {
  const { day, month } = pacificDayMonth(nowMs);
  const next = { ...record, recent: record.recent.filter((stamp) => nowMs - stamp < GOOGLE_GUARD_CONFIG.minuteWindowMs) };
  if (day > record.day) {
    next.day = day;
    next.dayCount = 0;
  }
  if (month > record.month) {
    next.month = month;
    next.monthCount = 0;
  }
  // Clock moved backwards: keep stored counters and do not grant a reset.
  if (day < record.day) {
    next.day = record.day;
    next.dayCount = record.dayCount;
  }
  if (month < record.month) {
    next.month = record.month;
    next.monthCount = record.monthCount;
  }
  return next;
}

function extractSessionToken(root: unknown): string {
  const text = JSON.stringify(root);
  const match = text.match(/[?&]session=([^"&]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : "";
}

function isRootUrl(url: string): boolean {
  return url.includes("tile.googleapis.com") && url.includes("/v1/3dtiles/root.json");
}

function isBlockedGoogleUrl(url: string): boolean {
  if (!url.includes("googleapis.com") && !url.includes("google.com")) return false;
  return (
    url.includes("/v1/createSession") ||
    url.includes("/v1/streetview") ||
    url.includes("/tile/v1/streetview") ||
    url.includes("mapTiles") ||
    /\/v1\/(roadmap|satellite|terrain)\b/.test(url) ||
    url.includes("/v1/2dtiles")
  );
}

export class GoogleSessionGuard {
  private session: GoogleSession | null = null;
  private sessionKey = "";
  private inflight: Promise<GoogleSessionResult> | null = null;
  private tileFailureStatus: number | null = null;
  private tileFailureConsumed = false;

  constructor(private readonly deps: GoogleGuardDeps) {}

  getActiveSession(apiKey: string): GoogleSession | null {
    if (!this.session || this.sessionKey !== apiKey) return null;
    if (this.deps.now() >= this.session.expiresAtMs) return null;
    return this.session;
  }

  getUsage(): GoogleUsageRecord | null {
    try {
      const storage = this.deps.storage();
      if (!storage) return null;
      const parsed = parseRecord(storage.getItem(GOOGLE_GUARD_CONFIG.storageKey), this.deps.now());
      return parsed;
    } catch {
      return null;
    }
  }

  invalidateSession(_reason: "expired" | "rejected" | "key-changed"): void {
    this.session = null;
    this.sessionKey = "";
  }

  consumeTileFailure(): number | null {
    if (this.tileFailureStatus === null || this.tileFailureConsumed) return null;
    this.tileFailureConsumed = true;
    return this.tileFailureStatus;
  }

  async acquireSession(input: {
    apiKey: string;
    location: LocationDefinition;
    userInitiated: boolean;
  }): Promise<GoogleSessionResult> {
    const key = input.apiKey.trim();
    if (!key) {
      return { ok: false, fallback: { active: "open", reason: "missing-key", message: GOOGLE_MESSAGES.missingKey } };
    }
    if (!googleSupported(input.location)) {
      return { ok: false, fallback: { active: "open", reason: "unsupported-location", message: GOOGLE_MESSAGES.unsupported } };
    }
    const active = this.getActiveSession(key);
    if (active) return { ok: true, session: active, reused: true };
    if (this.session && this.deps.now() >= this.session.expiresAtMs) {
      this.invalidateSession("expired");
      if (!input.userInitiated) {
        return { ok: false, fallback: { active: "open", reason: "session-expired", message: GOOGLE_MESSAGES.expired } };
      }
    }
    if (!input.userInitiated) {
      return { ok: false, fallback: { active: "open", reason: "load-error", message: GOOGLE_MESSAGES.load } };
    }
    if (this.inflight) return this.inflight;
    this.inflight = this.dispatchRoot(key).finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  guardedFetch: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (isBlockedGoogleUrl(url)) {
      return new Response("blocked", { status: 403 });
    }
    if (this.tileFailureStatus !== null) {
      return new Response("tile request blocked", { status: this.tileFailureStatus });
    }
    if (isRootUrl(url)) {
      if (this.session && this.deps.now() < this.session.expiresAtMs) {
        return new Response(JSON.stringify(this.session.root), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("root request blocked", { status: 403 });
    }
    const response = await this.deps.fetch(input, init);
    if (response.status === 401 || response.status === 403 || response.status === 429) {
      this.tileFailureStatus = response.status;
    }
    return response;
  };

  private async dispatchRoot(apiKey: string): Promise<GoogleSessionResult> {
    if (!this.deps.lock) {
      return { ok: false, fallback: { active: "open", reason: "storage-unavailable", message: GOOGLE_MESSAGES.storage } };
    }
    let reserved = false;
    try {
      reserved = await this.deps.lock(GOOGLE_GUARD_CONFIG.lockName, () => this.reserveSlot());
    } catch {
      return { ok: false, fallback: { active: "open", reason: "storage-unavailable", message: GOOGLE_MESSAGES.storage } };
    }
    if (!reserved) {
      const usage = this.getUsage();
      if (!usage) {
        return { ok: false, fallback: { active: "open", reason: "storage-unavailable", message: GOOGLE_MESSAGES.storage } };
      }
      const rolled = rollRecord(usage, this.deps.now());
      if (rolled.monthCount >= GOOGLE_GUARD_CONFIG.maxRootRequestsPerMonth) {
        return { ok: false, fallback: { active: "open", reason: "monthly-limit", message: GOOGLE_MESSAGES.monthly } };
      }
      if (rolled.dayCount >= GOOGLE_GUARD_CONFIG.maxRootRequestsPerDay) {
        return { ok: false, fallback: { active: "open", reason: "daily-limit", message: GOOGLE_MESSAGES.daily } };
      }
      return { ok: false, fallback: { active: "open", reason: "minute-limit", message: GOOGLE_MESSAGES.minute } };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GOOGLE_GUARD_CONFIG.rootTimeoutMs);
    try {
      const response = await this.deps.fetch(
        `https://tile.googleapis.com/v1/3dtiles/root.json?key=${encodeURIComponent(apiKey)}`,
        { signal: controller.signal },
      );
      if (response.status === 429) {
        return { ok: false, fallback: { active: "open", reason: "quota-exceeded", message: GOOGLE_MESSAGES.quota } };
      }
      if (!response.ok) {
        return { ok: false, fallback: { active: "open", reason: "load-error", message: GOOGLE_MESSAGES.load } };
      }
      const root = await response.json();
      const startedAtMs = this.deps.now();
      this.session = {
        root,
        sessionToken: extractSessionToken(root),
        startedAtMs,
        expiresAtMs: startedAtMs + GOOGLE_GUARD_CONFIG.sessionLifetimeMs,
      };
      this.sessionKey = apiKey;
      return { ok: true, session: this.session, reused: false };
    } catch {
      return { ok: false, fallback: { active: "open", reason: "load-error", message: GOOGLE_MESSAGES.load } };
    } finally {
      clearTimeout(timer);
    }
  }

  private reserveSlot(): boolean {
    let storage: GoogleGuardStorage | null;
    try {
      storage = this.deps.storage();
    } catch {
      return false;
    }
    if (!storage) return false;
    let raw: string | null;
    try {
      raw = storage.getItem(GOOGLE_GUARD_CONFIG.storageKey);
    } catch {
      return false;
    }
    const parsed = parseRecord(raw, this.deps.now());
    if (!parsed) return false;
    const rolled = rollRecord(parsed, this.deps.now());
    if (rolled.monthCount >= GOOGLE_GUARD_CONFIG.maxRootRequestsPerMonth) return false;
    if (rolled.dayCount >= GOOGLE_GUARD_CONFIG.maxRootRequestsPerDay) return false;
    if (rolled.recent.length >= GOOGLE_GUARD_CONFIG.maxRootRequestsPerMinute) return false;
    const next: GoogleUsageRecord = {
      ...rolled,
      dayCount: rolled.dayCount + 1,
      monthCount: rolled.monthCount + 1,
      recent: [...rolled.recent, this.deps.now()],
    };
    try {
      storage.setItem(GOOGLE_GUARD_CONFIG.storageKey, JSON.stringify(next));
      const readBack = storage.getItem(GOOGLE_GUARD_CONFIG.storageKey);
      if (readBack !== JSON.stringify(next)) return false;
    } catch {
      return false;
    }
    return true;
  }
}

export function createBrowserGoogleGuard(): GoogleSessionGuard {
  const originalFetch = window.fetch.bind(window);
  const guard = new GoogleSessionGuard({
    storage: () => {
      try {
        const probe = "__aether_google_probe__";
        window.localStorage.setItem(probe, "1");
        window.localStorage.removeItem(probe);
        return window.localStorage;
      } catch {
        return null;
      }
    },
    lock: navigator.locks ? (name, fn) => navigator.locks.request(name, () => fn()) : null,
    fetch: originalFetch,
    now: () => Date.now(),
  });
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("tile.googleapis.com") || url.includes("cesium.com")) {
      return guard.guardedFetch(input, init);
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  return guard;
}
