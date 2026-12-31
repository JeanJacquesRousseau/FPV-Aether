import { describe, expect, it } from "vitest";
import { parseLocationsCatalog } from "../../src/data/locationsCatalog";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  GOOGLE_GUARD_CONFIG,
  GOOGLE_MESSAGES,
  GoogleSessionGuard,
  googleSupported,
  type GoogleGuardStorage,
  type GoogleUsageRecord,
} from "../../src/world/googleGuard";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const catalog = parseLocationsCatalog(JSON.parse(readFileSync(join(root, "public/data/locations.json"), "utf8")));
const montreal = catalog.locations.find((item) => item.id === "montreal")!;
const cabarete = catalog.locations.find((item) => item.id === "cabarete")!;
const testField = catalog.locations.find((item) => item.id === "test-field")!;
const puertoPlata = catalog.locations.find((item) => item.id === "puerto-plata")!;

class MemoryStorage implements GoogleGuardStorage {
  private readonly data = new Map<string, string>();
  fail = false;
  getItem(key: string): string | null {
    if (this.fail) throw new Error("storage");
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.fail) throw new Error("storage");
    this.data.set(key, value);
  }
}

function usage(partial: Partial<GoogleUsageRecord> = {}): GoogleUsageRecord {
  return {
    version: 1,
    day: "2026-12-29",
    dayCount: 0,
    month: "2026-12",
    monthCount: 0,
    recent: [],
    ...partial,
  };
}

function makeGuard(options: {
  storage?: MemoryStorage | null;
  lock?: boolean;
  now?: number;
  fetchImpl?: typeof fetch;
}) {
  const storage = options.storage === undefined ? new MemoryStorage() : options.storage;
  let now = options.now ?? Date.parse("2026-12-29T20:00:00Z");
  const calls: string[] = [];
  const guard = new GoogleSessionGuard({
    storage: () => storage,
    lock: options.lock === false ? null : async (_name, fn) => fn(),
    fetch: (async (input) => {
      const url = String(input);
      calls.push(url);
      if (options.fetchImpl) return options.fetchImpl(input);
      return new Response(JSON.stringify({ root: true, uri: "https://tile.googleapis.com/tile?session=abc" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch,
    now: () => now,
  });
  return {
    guard,
    storage,
    calls,
    setNow: (value: number) => {
      now = value;
    },
  };
}

describe("Google session guard", () => {
  it("keeps the trial-credit caps and stays off by default", () => {
    expect(GOOGLE_GUARD_CONFIG.enabledByDefault).toBe(false);
    expect(GOOGLE_GUARD_CONFIG.maxRootRequestsPerDay).toBe(30);
    expect(GOOGLE_GUARD_CONFIG.maxRootRequestsPerMonth).toBe(1000);
    expect(GOOGLE_GUARD_CONFIG.maxRootRequestsPerMinute).toBe(5);
  });

  it("does not offer photorealistic 3D for the Puerto Plata release location", async () => {
    expect(googleSupported(puertoPlata)).toBe(false);
    const { guard, calls } = makeGuard({});
    const result = await guard.acquireSession({ apiKey: "k", location: puertoPlata, userInitiated: true });
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("does not request a root session unless the user turns the layer on", async () => {
    const { guard, calls } = makeGuard({});
    const result = await guard.acquireSession({ apiKey: "test-key", location: montreal, userInitiated: false });
    expect(result.ok).toBe(false);
    expect(calls).toHaveLength(0);
    expect(guard.getUsage()?.dayCount ?? 0).toBe(0);
  });

  it("refuses missing, empty, and unsupported locations without fetching", async () => {
    const { guard, calls } = makeGuard({});
    expect((await guard.acquireSession({ apiKey: "  ", location: montreal, userInitiated: true })).ok).toBe(false);
    const dr = await guard.acquireSession({ apiKey: "k", location: cabarete, userInitiated: true });
    const field = await guard.acquireSession({ apiKey: "k", location: testField, userInitiated: true });
    expect(dr.ok).toBe(false);
    expect(field.ok).toBe(false);
    if (!dr.ok) expect(dr.fallback.message).toBe(GOOGLE_MESSAGES.unsupported);
    expect(calls).toHaveLength(0);
  });

  it("counts one root request and reuses the in-memory session", async () => {
    const { guard, calls, storage } = makeGuard({});
    const first = await guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    const second = await guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    expect(first.ok && !first.reused).toBe(true);
    expect(second.ok && second.reused).toBe(true);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(storage!.getItem(GOOGLE_GUARD_CONFIG.storageKey)!).dayCount).toBe(1);
  });

  it("enforces daily, monthly, and per-minute limits", async () => {
    const storage = new MemoryStorage();
    storage.setItem(GOOGLE_GUARD_CONFIG.storageKey, JSON.stringify(usage({ dayCount: 30, monthCount: 30 })));
    const daily = makeGuard({ storage });
    const dailyResult = await daily.guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    expect(dailyResult.ok).toBe(false);
    if (!dailyResult.ok) expect(dailyResult.fallback.reason).toBe("daily-limit");
    expect(daily.calls).toHaveLength(0);

    const monthStore = new MemoryStorage();
    monthStore.setItem(GOOGLE_GUARD_CONFIG.storageKey, JSON.stringify(usage({ dayCount: 0, monthCount: 1000 })));
    const monthly = makeGuard({ storage: monthStore });
    const monthlyResult = await monthly.guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    expect(monthlyResult.ok).toBe(false);
    if (!monthlyResult.ok) expect(monthlyResult.fallback.reason).toBe("monthly-limit");

    const minuteStore = new MemoryStorage();
    const now = Date.parse("2026-12-29T20:00:00Z");
    minuteStore.setItem(
      GOOGLE_GUARD_CONFIG.storageKey,
      JSON.stringify(usage({ recent: [now - 1000, now - 2000, now - 3000, now - 4000, now - 5000] })),
    );
    const minute = makeGuard({ storage: minuteStore, now });
    const minuteResult = await minute.guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    expect(minuteResult.ok).toBe(false);
    if (!minuteResult.ok) expect(minuteResult.fallback.reason).toBe("minute-limit");
  });

  it("resets daily counters at Pacific midnight and ignores a backward clock", async () => {
    const storage = new MemoryStorage();
    storage.setItem(
      GOOGLE_GUARD_CONFIG.storageKey,
      JSON.stringify(usage({ day: "2026-12-29", dayCount: 30, month: "2026-12", monthCount: 30 })),
    );
    const nextDay = makeGuard({ storage, now: Date.parse("2026-12-30T08:00:00Z") });
    const allowed = await nextDay.guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    expect(allowed.ok).toBe(true);

    const backStore = new MemoryStorage();
    backStore.setItem(
      GOOGLE_GUARD_CONFIG.storageKey,
      JSON.stringify(usage({ day: "2026-12-30", dayCount: 30, month: "2026-12", monthCount: 40 })),
    );
    const back = makeGuard({ storage: backStore, now: Date.parse("2026-12-29T20:00:00Z") });
    const refused = await back.guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    expect(refused.ok).toBe(false);
  });

  it("refuses when storage or locks are unavailable and never persists a token", async () => {
    const failing = new MemoryStorage();
    failing.fail = true;
    const noStore = makeGuard({ storage: failing });
    const a = await noStore.guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.fallback.reason).toBe("storage-unavailable");

    const noLock = makeGuard({ lock: false });
    const b = await noLock.guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    expect(b.ok).toBe(false);
    expect(noLock.calls).toHaveLength(0);

    const ok = makeGuard({});
    await ok.guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    const stored = ok.storage!.getItem(GOOGLE_GUARD_CONFIG.storageKey)!;
    expect(stored).not.toContain("session");
    expect(stored).not.toContain("abc");
    expect(stored).not.toContain("k");
  });

  it("records a child-tile 401, 403, or 429 and stops later Google fetches", async () => {
    const { guard, calls } = makeGuard({
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes("root.json")) {
          return new Response(JSON.stringify({ uri: "https://tile.googleapis.com/tile?session=abc" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("nope", { status: 403 });
      },
    });
    await guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    const failed = await guard.guardedFetch("https://tile.googleapis.com/v1/3dtiles/tile.glb?session=abc");
    expect(failed.status).toBe(403);
    expect(guard.consumeTileFailure()).toBe(403);
    expect(guard.consumeTileFailure()).toBeNull();
    const blocked = await guard.guardedFetch("https://tile.googleapis.com/v1/3dtiles/tile.glb?session=abc");
    expect(blocked.status).toBe(403);
    expect(calls.filter((url) => url.includes("tile.glb"))).toHaveLength(1);
  });

  it("blocks unguarded root, 2D, and Street View requests", async () => {
    const { guard } = makeGuard({});
    const root = await guard.guardedFetch("https://tile.googleapis.com/v1/3dtiles/root.json?key=k");
    const street = await guard.guardedFetch("https://tile.googleapis.com/v1/streetview/tiles/1");
    expect(root.status).toBe(403);
    expect(street.status).toBe(403);
  });

  it("joins concurrent enables into one root request", async () => {
    let resolveFetch: ((value: Response) => void) | undefined;
    const { guard, calls } = makeGuard({
      fetchImpl: () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    });
    const a = guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    const b = guard.acquireSession({ apiKey: "k", location: montreal, userInitiated: true });
    await Promise.resolve();
    if (!resolveFetch) throw new Error("fetch did not start");
    resolveFetch(
      new Response(JSON.stringify({ session: "abc" }), { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra.ok && rb.ok).toBe(true);
    expect(calls).toHaveLength(1);
  });
});
