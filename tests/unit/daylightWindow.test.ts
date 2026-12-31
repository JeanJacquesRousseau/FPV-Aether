import { describe, expect, it } from "vitest";
import { clampToDaylight, daylightWindow, FLYABLE_SUN_ELEVATION_DEG } from "../../src/environment/daylightWindow";
import { localTimeToUtc, solarPosition } from "../../src/environment/solar";

const malecon = { id: "puerto-plata", origin: { lat: 19.798, lon: -70.687, elevationM: 0 } };

function elevation(date: string, hour: number): number {
  return solarPosition(malecon, localTimeToUtc(date, hour, "America/Santo_Domingo")).elevationDeg;
}

describe("daylight window", () => {
  it("holds 23:00 at dusk, 03:00 at dawn, and leaves 12:00 unchanged", () => {
    const date = "2026-01-15";
    const window = daylightWindow(date);
    expect(clampToDaylight(date, 23).held).toBe("dusk");
    expect(clampToDaylight(date, 23).hour).toBeCloseTo(window.duskHour, 5);
    expect(clampToDaylight(date, 3).held).toBe("dawn");
    expect(clampToDaylight(date, 3).hour).toBeCloseTo(window.dawnHour, 5);
    expect(clampToDaylight(date, 12)).toEqual({ hour: 12, held: null });
  });

  it("matches the −4° window for Jan 15 and Jun 21", () => {
    for (const date of ["2026-01-15", "2026-06-21"]) {
      const window = daylightWindow(date);
      expect(elevation(date, window.dawnHour)).toBeCloseTo(FLYABLE_SUN_ELEVATION_DEG, 2);
      expect(elevation(date, window.duskHour)).toBeCloseTo(FLYABLE_SUN_ELEVATION_DEG, 2);
      expect(window.dawnHour).toBeGreaterThan(4);
      expect(window.duskHour).toBeLessThan(21);
      expect(window.duskHour).toBeGreaterThan(window.dawnHour);
    }
    const winter = daylightWindow("2026-01-15");
    const summer = daylightWindow("2026-06-21");
    expect(summer.duskHour - summer.dawnHour).toBeGreaterThan(winter.duskHour - winter.dawnHour);
  });
});
