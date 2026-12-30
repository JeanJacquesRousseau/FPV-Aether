/**
 * Time-of-day adapter over EnvironmentRenderer.
 *
 * #21 passes Malecón local civil fields straight through. This file never reads the wall clock.
 * The renderer owns setTimeOfDay / getTimeOfDay / onTimeOfDayChanged and the debounced
 * sky-reflection recapture.
 */

import type { TimeOfDay, TimeOfDayInput, TimeOfDayOptions } from "./timeOfDay";

export type { TimeOfDay, TimeOfDayInput, TimeOfDayOptions };

export interface TimeOfDayTarget {
  setTimeOfDay(time: TimeOfDayInput, options?: TimeOfDayOptions): void;
  getTimeOfDay(): TimeOfDay;
  onTimeOfDayChanged(listener: (time: TimeOfDay) => void): () => void;
}

export interface TimeOfDaySource {
  setTimeOfDay(time: TimeOfDayInput, options?: TimeOfDayOptions): void;
  getTimeOfDay(): TimeOfDay;
  onTimeOfDayChanged(listener: (time: TimeOfDay) => void): () => void;
}

export function createTimeOfDaySource(target: TimeOfDayTarget): TimeOfDaySource {
  return {
    setTimeOfDay(time, options) {
      target.setTimeOfDay(time, options);
    },
    getTimeOfDay() {
      return target.getTimeOfDay();
    },
    onTimeOfDayChanged(listener) {
      return target.onTimeOfDayChanged(listener);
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
