import { describe, expect, it } from "vitest";
import { chargedSummary, describeExclusions, previewClosure, shortDate } from "./preview";

const MON_SAT = [1, 2, 3, 4, 5, 6];
const DEC_HOLIDAYS = [
  { date: "2025-12-25", name: "Christmas Day" },
  { date: "2025-12-26", name: "Boxing Day" },
  { date: "2026-01-01", name: "New Year's Day" },
];

describe("previewClosure — the guide's worked example", () => {
  const p = previewClosure({ start: "2025-12-23", end: "2026-01-01", workingDaysOfWeek: MON_SAT, holidays: DEC_HOLIDAYS });

  it("charges 6 working days: 23, 24, 27, 29, 30, 31 Dec", () => {
    expect(p.valid).toBe(true);
    expect(p.chargedDays).toBe(6);
    expect(p.chargedDates).toEqual(["2025-12-23", "2025-12-24", "2025-12-27", "2025-12-29", "2025-12-30", "2025-12-31"]);
  });

  it("leaves 15 of 21 annual days", () => {
    expect(21 - p.chargedDays).toBe(15);
  });

  it("explains what was left out: the three holidays and Sunday", () => {
    expect(describeExclusions(p)).toBe("25 Dec, 26 Dec, 1 Jan, and Sunday");
    expect(chargedSummary(p)).toBe("6 working days charged");
  });

  it("has no warning when the holidays are recorded", () => {
    expect(p.warnings).toEqual([]);
  });

  it("splits by calendar year (everything is in 2025 because 1 Jan is a holiday)", () => {
    expect(p.byYear).toEqual([{ year: 2025, days: 6 }]);
  });
});

describe("previewClosure — year split and work week", () => {
  it("splits a closure that spans year-end", () => {
    const p = previewClosure({ start: "2025-12-29", end: "2026-01-03", workingDaysOfWeek: MON_SAT, holidays: [] });
    // 29, 30, 31 Dec (3) and 2, 3 Jan (Fri, Sat) plus 1 Jan (Thu) = 3
    expect(p.byYear).toEqual([
      { year: 2025, days: 3 },
      { year: 2026, days: 3 },
    ]);
  });

  it("honours a Monday-to-Friday work week", () => {
    const p = previewClosure({ start: "2026-03-02", end: "2026-03-08", workingDaysOfWeek: [1, 2, 3, 4, 5], holidays: [] });
    expect(p.chargedDays).toBe(5);
    expect(describeExclusions(p)).toBe("Saturday, and Sunday");
  });

  it("a holiday that falls on a non-working day is reported as a holiday once", () => {
    const p = previewClosure({
      start: "2026-03-02",
      end: "2026-03-08",
      workingDaysOfWeek: [1, 2, 3, 4, 5],
      holidays: [{ date: "2026-03-07", name: "Special day" }],
    });
    expect(p.excluded.filter((e) => e.date === "2026-03-07")).toEqual([
      { date: "2026-03-07", reason: "public_holiday", label: "Special day" },
    ]);
  });

  it("a one-day closure on a working day charges 1 day (singular wording)", () => {
    const p = previewClosure({ start: "2026-03-04", end: "2026-03-04", workingDaysOfWeek: MON_SAT, holidays: [] });
    expect(p.chargedDays).toBe(1);
    expect(chargedSummary(p)).toBe("1 working day charged");
  });

  it("a closure with no chargeable day says so", () => {
    const p = previewClosure({ start: "2026-03-08", end: "2026-03-08", workingDaysOfWeek: MON_SAT, holidays: [] });
    expect(p.chargedDays).toBe(0);
    expect(chargedSummary(p)).toBe("No working days charged");
  });
});

describe("previewClosure — missing holidays", () => {
  it("warns when 25 Dec is in range and not recorded", () => {
    const p = previewClosure({ start: "2025-12-23", end: "2025-12-31", workingDaysOfWeek: MON_SAT, holidays: [] });
    expect(p.chargedDays).toBe(8); // 23, 24, 25, 26, 27, 29, 30, 31
    expect(p.warnings.some((w) => w.includes("25 Dec (Christmas Day)"))).toBe(true);
    expect(p.warnings.some((w) => w.includes("26 Dec (Boxing Day)"))).toBe(true);
  });

  it("does not warn about a holiday that falls on a Sunday (it would not be charged anyway)", () => {
    // 1 Jan 2023 is a Sunday; the observed Monday 2 Jan is what matters.
    const p = previewClosure({ start: "2022-12-28", end: "2023-01-03", workingDaysOfWeek: MON_SAT, holidays: [] });
    expect(p.warnings.some((w) => w.includes("1 Jan"))).toBe(false);
    expect(p.warnings.some((w) => w.includes("2 Jan (New Year's Day (observed))"))).toBe(true);
  });
});

describe("previewClosure — invalid input", () => {
  it("returns nothing to show until both dates are filled", () => {
    expect(previewClosure({ start: "", end: "2026-01-01", workingDaysOfWeek: MON_SAT, holidays: [] })).toMatchObject({ valid: false, error: null });
  });
  it("rejects an end before the start", () => {
    const p = previewClosure({ start: "2026-03-05", end: "2026-03-01", workingDaysOfWeek: MON_SAT, holidays: [] });
    expect(p.valid).toBe(false);
    expect(p.error).toMatch(/can't be before/);
  });
  it("rejects a closure longer than the database allows (121 days)", () => {
    expect(previewClosure({ start: "2026-01-01", end: "2026-05-01", workingDaysOfWeek: MON_SAT, holidays: [] }).valid).toBe(true); // exactly 120 days apart
    expect(previewClosure({ start: "2026-01-01", end: "2026-05-02", workingDaysOfWeek: MON_SAT, holidays: [] }).valid).toBe(false);
  });
  it("rejects malformed dates", () => {
    expect(previewClosure({ start: "23/12/2025", end: "2026-01-01", workingDaysOfWeek: MON_SAT, holidays: [] }).valid).toBe(false);
  });
});

describe("shortDate", () => {
  it("prints the day without a leading zero", () => {
    expect(shortDate("2026-01-01")).toBe("1 Jan");
    expect(shortDate("2025-12-25")).toBe("25 Dec");
  });
});
