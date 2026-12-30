/** Wall clock, read once. Civil hh:mm is the Malecón local time at 19.798°N, -70.687°W. Rendering only; no flight drift. */

export const SESSION_TIME_KEY = "aether-fpv-time-v1";

export interface SessionClock {
  localDate: string;
  /** Hours from local midnight, clamped to 00:00–23:59. */
  localHour: number;
  source: "clock" | "manual";
}

export function clampLocalHour(hour: number): number {
  if (!Number.isFinite(hour)) return 0;
  return Math.min(23 + 59 / 60, Math.max(0, hour));
}

export function snapQuarterHour(hour: number): number {
  return clampLocalHour(Math.round(clampLocalHour(hour) * 4) / 4);
}

export function readWallClock(now: Date = new Date()): SessionClock {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const localHour = clampLocalHour(now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600);
  return { localDate: `${year}-${month}-${day}`, localHour, source: "clock" };
}

export function formatLocalHour(hour: number): string {
  const clamped = clampLocalHour(hour);
  const total = Math.min(23 * 60 + 59, Math.round(clamped * 60));
  const hh = String(Math.floor(total / 60)).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function parseClockParam(raw: string | null): SessionClock | null {
  if (!raw) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const hour = Number(match[1]) + Number(match[2]) / 60;
  const wall = readWallClock();
  return { localDate: wall.localDate, localHour: clampLocalHour(hour), source: "manual" };
}

export function loadSessionClock(store: { getItem(key: string): string | null } | null, now: Date = new Date()): SessionClock {
  const wall = readWallClock(now);
  if (!store) return wall;
  try {
    const raw = store.getItem(SESSION_TIME_KEY);
    if (!raw) return wall;
    const parsed = JSON.parse(raw) as Partial<SessionClock>;
    if (parsed.source !== "manual") return wall;
    if (typeof parsed.localDate !== "string" || typeof parsed.localHour !== "number") return wall;
    return { localDate: parsed.localDate, localHour: clampLocalHour(parsed.localHour), source: "manual" };
  } catch {
    return wall;
  }
}

export function saveSessionClock(store: { setItem(key: string, value: string): void } | null, clock: SessionClock): void {
  if (!store) return;
  try {
    store.setItem(SESSION_TIME_KEY, JSON.stringify({ ...clock, localHour: clampLocalHour(clock.localHour) }));
  } catch {
    // Persistence is optional.
  }
}
