/**
 * Time-of-day adapter.
 *
 * #21 passes the PC wall-clock fields straight through. This file never reads the wall clock.
 * The fields are Malecón local time (AST). FPV Environment will own
 * setTimeOfDay / getTimeOfDay / onTimeOfDayChanged and the debounced PMREM recapture.
 * Until that API is on the renderer, the adapter maps onto the existing preset sun clock.
 * Switching over is the one branch below that prefers setTimeOfDay when it exists.
 */

export interface TimeOfDay {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export interface TimeOfDayTarget {
  setClock(date: string, hour: number, options?: { transitionS?: number }): void;
  setTimeOfDay?(time: TimeOfDay | Date, options?: { transitionS?: number }): void;
  getTimeOfDay?(): TimeOfDay;
  onTimeOfDayChanged?(listener: (time: TimeOfDay) => void): () => void;
  getSunState?(): unknown;
}

export interface TimeOfDaySource {
  setTimeOfDay(time: TimeOfDay | Date, options?: { transitionS?: number }): void;
  getTimeOfDay(): TimeOfDay;
  onTimeOfDayChanged(listener: (time: TimeOfDay) => void): () => void;
}

function fromDate(time: Date): TimeOfDay {
  return {
    year: time.getFullYear(),
    month: time.getMonth() + 1,
    day: time.getDate(),
    hour: time.getHours(),
    minute: time.getMinutes(),
  };
}

function clampTime(time: TimeOfDay): TimeOfDay {
  const hour = Math.min(23, Math.max(0, Math.trunc(time.hour)));
  const minute = Math.min(59, Math.max(0, Math.trunc(time.minute)));
  return { year: time.year, month: time.month, day: time.day, hour, minute };
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function createTimeOfDaySource(target: TimeOfDayTarget): TimeOfDaySource {
  let current: TimeOfDay = { year: 2026, month: 1, day: 15, hour: 9, minute: 0 };
  const listeners = new Set<(time: TimeOfDay) => void>();

  const emit = (time: TimeOfDay) => {
    current = time;
    for (const listener of listeners) listener(time);
  };

  if (target.onTimeOfDayChanged) {
    target.onTimeOfDayChanged((time) => emit(clampTime(time)));
  }

  return {
    setTimeOfDay(time, options) {
      const next = clampTime(time instanceof Date ? fromDate(time) : time);
      // Use Environment's API when the renderer provides it.
      if (target.setTimeOfDay) target.setTimeOfDay(time instanceof Date ? time : next, options);
      else {
        const date = `${next.year}-${pad(next.month)}-${pad(next.day)}`;
        target.setClock(date, next.hour + next.minute / 60, options);
      }
      if (!target.onTimeOfDayChanged) emit(next);
    },
    getTimeOfDay() {
      return target.getTimeOfDay ? clampTime(target.getTimeOfDay()) : current;
    },
    onTimeOfDayChanged(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function timeOfDayFromClock(localDate: string, localHour: number): TimeOfDay {
  const [year, month, day] = localDate.split("-").map(Number);
  const clamped = Math.min(23 + 59 / 60, Math.max(0, localHour));
  const hour = Math.floor(clamped);
  const minute = Math.min(59, Math.round((clamped - hour) * 60));
  return { year: year ?? 2026, month: month ?? 1, day: day ?? 1, hour, minute };
}
