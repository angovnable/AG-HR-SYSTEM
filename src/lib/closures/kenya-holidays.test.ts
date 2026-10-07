import { describe, expect, it } from "vitest";
import { easterSunday, suggestedKenyanHolidays } from "./kenya-holidays";

describe("easterSunday", () => {
  it("matches known dates", () => {
    expect(easterSunday(2024)).toBe("2024-03-31");
    expect(easterSunday(2025)).toBe("2025-04-20");
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
  });
});

describe("suggestedKenyanHolidays", () => {
  it("2026: fixed dates, Good Friday and Easter Monday, in date order", () => {
    const list = suggestedKenyanHolidays(2026);
    expect(list.map((h) => `${h.date} ${h.name}`)).toEqual([
      "2026-01-01 New Year's Day",
      "2026-04-03 Good Friday",
      "2026-04-06 Easter Monday",
      "2026-05-01 Labour Day",
      "2026-06-01 Madaraka Day",
      "2026-10-20 Mashujaa Day",
      "2026-12-12 Jamhuri Day",
      "2026-12-25 Christmas Day",
      "2026-12-26 Boxing Day",
    ]);
  });

  it("a holiday on a Sunday moves to the next day that is not itself a holiday", () => {
    // 2023: 1 Jan is a Sunday -> Monday 2 Jan observed.
    const list2023 = suggestedKenyanHolidays(2023);
    expect(list2023).toContainEqual({ date: "2023-01-02", name: "New Year's Day (observed)" });
    // 2022: 25 Dec is a Sunday and 26 Dec is Boxing Day -> the observed day is Tuesday 27 Dec.
    const list2022 = suggestedKenyanHolidays(2022);
    expect(list2022).toContainEqual({ date: "2022-12-27", name: "Christmas Day (observed)" });
  });

  it("has no duplicate dates", () => {
    for (const year of [2022, 2023, 2024, 2025, 2026, 2027, 2028]) {
      const dates = suggestedKenyanHolidays(year).map((h) => h.date);
      expect(new Set(dates).size).toBe(dates.length);
    }
  });
});
