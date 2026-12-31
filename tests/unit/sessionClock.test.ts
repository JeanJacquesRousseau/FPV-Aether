import { describe, expect, it } from "vitest";
import {
  clampLocalHour,
  formatLocalHour,
  loadSessionClock,
  readWallClock,
  saveSessionClock,
  snapQuarterHour,
} from "../../src/environment/sessionClock";
import { createMemoryStore } from "../../src/input/storage";

describe("session clock", () => {
  it("reads the wall clock once and formats the Malecón civil time", () => {
    for (const stamp of ["2026-12-30T07:00:00", "2026-12-30T12:00:00", "2026-12-30T18:30:00", "2026-12-30T23:00:00"]) {
      const clock = readWallClock(new Date(stamp));
      expect(formatLocalHour(clock.localHour)).toBe(stamp.slice(11, 16));
      expect(clock.source).toBe("clock");
    }
  });

  it("clamps to 00:00–23:59 and snaps the Options slider to 15 minutes", () => {
    expect(clampLocalHour(-1)).toBe(0);
    expect(clampLocalHour(24)).toBe(23 + 59 / 60);
    expect(formatLocalHour(clampLocalHour(24))).toBe("23:59");
    expect(snapQuarterHour(18.6)).toBe(18.5);
  });

  it("persists a manual time and Use my clock returns to the wall clock", () => {
    const store = createMemoryStore();
    const wall = readWallClock(new Date("2026-12-30T07:00:00"));
    expect(loadSessionClock(store, new Date("2026-12-30T07:00:00"))).toEqual(wall);
    saveSessionClock(store, { localDate: wall.localDate, localHour: 22, source: "manual" });
    expect(loadSessionClock(store, new Date("2026-12-30T07:00:00")).localHour).toBe(22);
    saveSessionClock(store, { ...wall, source: "clock" });
    expect(loadSessionClock(store, new Date("2026-12-30T12:00:00")).localHour).toBe(12);
  });
});
