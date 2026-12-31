import { describe, expect, it } from "vitest";
import { createTimeOfDaySource, timeOfDayFromClock, type TimeOfDay } from "../../src/environment/timeOfDaySource";

function fakeRenderer() {
  let current: TimeOfDay = { year: 2026, month: 1, day: 15, hour: 9, minute: 0 };
  const listeners = new Set<(time: TimeOfDay) => void>();
  return {
    setTimeOfDay(time: TimeOfDay | Date) {
      current = time instanceof Date
        ? { year: time.getFullYear(), month: time.getMonth() + 1, day: time.getDate(), hour: time.getHours(), minute: time.getMinutes() }
        : { ...time };
      for (const listener of listeners) listener({ ...current });
    },
    getTimeOfDay() {
      return { ...current };
    },
    onTimeOfDayChanged(listener: (time: TimeOfDay) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

describe("time of day adapter", () => {
  it("forwards civil fields to EnvironmentRenderer and reports the renderer state", () => {
    const renderer = fakeRenderer();
    const source = createTimeOfDaySource(renderer);
    const seen: string[] = [];
    source.onTimeOfDayChanged((time) => seen.push(`${time.hour}:${time.minute}`));
    source.setTimeOfDay(timeOfDayFromClock("2026-12-30", 18.5));
    expect(source.getTimeOfDay()).toEqual({ year: 2026, month: 12, day: 30, hour: 18, minute: 30 });
    expect(seen).toEqual(["18:30"]);
  });

  it("maps a session clock hour onto minute fields", () => {
    expect(timeOfDayFromClock("2026-12-30", 7)).toEqual({ year: 2026, month: 12, day: 30, hour: 7, minute: 0 });
  });
});
