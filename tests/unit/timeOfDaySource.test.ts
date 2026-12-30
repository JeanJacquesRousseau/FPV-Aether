import { describe, expect, it } from "vitest";
import { createTimeOfDaySource, timeOfDayFromClock } from "../../src/environment/timeOfDaySource";

describe("time of day adapter", () => {
  it("maps wall-clock fields onto the preset sun clock without reading Date", () => {
    const calls: Array<{ date: string; hour: number }> = [];
    const source = createTimeOfDaySource({
      setClock(date, hour) {
        calls.push({ date, hour });
      },
    });
    const seen: string[] = [];
    source.onTimeOfDayChanged((time) => seen.push(`${time.hour}:${time.minute}`));
    source.setTimeOfDay({ year: 2026, month: 12, day: 30, hour: 18, minute: 30 });
    expect(calls).toEqual([{ date: "2026-12-30", hour: 18.5 }]);
    expect(source.getTimeOfDay()).toEqual({ year: 2026, month: 12, day: 30, hour: 18, minute: 30 });
    expect(seen).toEqual(["18:30"]);
  });

  it("prefers Environment setTimeOfDay when that API exists", () => {
    const calls: string[] = [];
    const source = createTimeOfDaySource({
      setClock() {
        calls.push("clock");
      },
      setTimeOfDay(time) {
        if (time instanceof Date) calls.push("date");
        else calls.push(`${time.hour}:${time.minute}`);
      },
    });
    source.setTimeOfDay(timeOfDayFromClock("2026-12-30", 7));
    expect(calls).toEqual(["7:0"]);
  });

  it("clamps hour and minute to 00:00–23:59", () => {
    const source = createTimeOfDaySource({ setClock() {} });
    source.setTimeOfDay({ year: 2026, month: 12, day: 30, hour: 24, minute: 90 });
    expect(source.getTimeOfDay()).toEqual({ year: 2026, month: 12, day: 30, hour: 23, minute: 59 });
  });
});
