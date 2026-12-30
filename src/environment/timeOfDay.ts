/**
 * Time of day for the release environment. Rendering only; nothing here is read by physics.
 *
 * The caller passes civil date and time fields. They are read as local time at the location
 * (Malecón: AST, UTC−4, no DST), never as the PC time zone. No clock is read here.
 */

export interface TimeOfDay {
  year: number;
  /** 1–12. */
  month: number;
  day: number;
  /** 0–23. */
  hour: number;
  /** 0–59. */
  minute: number;
}

/**
 * Accepted inputs: civil fields, or a Date whose *local* getters (getHours, ...) are the wall-clock
 * fields to use. A Date is never converted through its UTC instant, so the PC time zone does not
 * shift the Malecón sun.
 */
export type TimeOfDayInput = TimeOfDay | Date;

export interface TimeOfDayOptions {
  /** Blend the sun and lighting to the new time over this many seconds (sun slerp, or cross-fade
   *  when the change is over 90° or crosses the horizon). Default 0: snap. */
  transitionS?: number;
}

function finiteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** Days in a month of the proleptic Gregorian calendar. */
export function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/**
 * Normalise an input to integer civil fields. Throws RangeError on invalid input: non-numeric or
 * fractional fields, out-of-range values, and impossible calendar dates such as 30 February
 * (leap years respected).
 */
export function normalizeTimeOfDay(input: TimeOfDayInput): TimeOfDay {
  let t: TimeOfDay;
  if (input instanceof Date) {
    if (!Number.isFinite(input.getTime())) throw new RangeError("Invalid time of day.");
    t = {
      year: input.getFullYear(), month: input.getMonth() + 1, day: input.getDate(),
      hour: input.getHours(), minute: input.getMinutes(),
    };
  } else if (input && typeof input === "object") {
    const minute = input.minute ?? 0;
    if (![input.year, input.month, input.day, input.hour, minute].every(finiteNumber)) {
      throw new RangeError("Invalid time of day.");
    }
    if (![input.year, input.month, input.day, input.hour, minute].every(Number.isInteger)) {
      throw new RangeError("Time of day fields must be integers.");
    }
    t = { year: input.year, month: input.month, day: input.day, hour: input.hour, minute };
  } else {
    throw new RangeError("Invalid time of day.");
  }
  if (![t.year, t.month, t.day, t.hour, t.minute].every(finiteNumber)) throw new RangeError("Invalid time of day.");
  if (t.month < 1 || t.month > 12 || t.day < 1 || t.day > 31 || t.hour < 0 || t.hour > 23 || t.minute < 0 || t.minute > 59) {
    throw new RangeError("Time of day out of range.");
  }
  if (t.day > daysInMonth(t.year, t.month)) throw new RangeError("Time of day is not a calendar date.");
  // Years 0-99 are mapped to 1900-1999 by Date.UTC; shift by 400 years (same leap cycle) to check.
  const probe = new Date(0);
  probe.setUTCFullYear(t.year >= 0 && t.year <= 99 ? t.year + 400 : t.year, t.month - 1, t.day);
  if (!Number.isFinite(probe.getTime())) throw new RangeError("Time of day out of range.");
  return t;
}

/** UTC instant of a location-local civil time, using a fixed UTC offset in hours (AST: −4). */
export function localCivilToUtcMs(t: TimeOfDay, utcOffsetHours: number): number {
  return Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute) - utcOffsetHours * 3600000;
}

/** Civil fields of a UTC instant in a fixed offset zone. */
export function utcMsToLocalCivil(utcMs: number, utcOffsetHours: number): TimeOfDay {
  const d = new Date(utcMs + utcOffsetHours * 3600000);
  return {
    year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
    hour: d.getUTCHours(), minute: d.getUTCMinutes(),
  };
}

export function sameTimeOfDay(a: TimeOfDay, b: TimeOfDay): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day && a.hour === b.hour && a.minute === b.minute;
}

export function formatTimeOfDay(t: TimeOfDay): string {
  const p = (v: number, n = 2) => String(v).padStart(n, "0");
  return `${p(t.year, 4)}-${p(t.month)}-${p(t.day)} ${p(t.hour)}:${p(t.minute)}`;
}

/**
 * Progress of a sky-reflection fade (initial fade-in and time-of-day recapture cross-fade).
 * F23-5: reaches 1 only after at least fadeMs of wall time AND at least minFrames rendered frames,
 * and advances by at most 1/minFrames per rendered frame.
 */
export function reflectionFadeProgress(elapsedMs: number, renderedFrames: number, fadeMs = 500, minFrames = 8): number {
  const byTime = Math.max(0, elapsedMs) / fadeMs;
  const byFrames = Math.max(0, renderedFrames) / minFrames;
  const p = Math.min(1, byTime, byFrames);
  return p;
}
