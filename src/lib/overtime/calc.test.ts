import { describe, expect, it } from "vitest";
import {
  calculateOvertimePay,
  formatMinutes,
  isoToNairobiLocal,
  nairobiLocalToIso,
  normalizeClockTime,
  quoteOvertime,
  validateOvertimeSettings,
  wholeMinutesBetween,
} from "./calc";

// These numbers are the same ones pinned in supabase/tests/phase30_overtime.test.sql.
describe("calculateOvertimePay (mirror of overtime_calc_amount)", () => {
  it.each([
    [90, 500, 750],
    [80, 500, 667], // 666.67 -> 667
    [70, 500, 583], // 583.33 -> 583 (nearest, not up)
    [1, 500, 8], // 8.33 -> 8
    [5, 6, 1], // exactly half a shilling rounds up
    [60, 500, 500],
    [120, 500, 1000],
    [360, 500, 3000],
  ])("%i min at %i/hr = %i", (minutes, rate, expected) => {
    expect(calculateOvertimePay(minutes, rate)).toBe(expected);
  });

  it("pays nothing for no minutes or no rate", () => {
    expect(calculateOvertimePay(0, 500)).toBe(0);
    expect(calculateOvertimePay(60, 0)).toBe(0);
    expect(calculateOvertimePay(-5, 500)).toBe(0);
    expect(calculateOvertimePay(Number.NaN, 500)).toBe(0);
  });

  it("handles a rate with cents without float drift", () => {
    // 30 min at 333.33/hr = 166.665 -> 167 (half-up on the exact cents value)
    expect(calculateOvertimePay(30, 333.33)).toBe(167);
    // 3 min at 0.1/hr is far below half a shilling
    expect(calculateOvertimePay(3, 0.1)).toBe(0);
  });
});

describe("quoteOvertime", () => {
  it("caps paid minutes at the daily maximum (the guide's 9.5 h example pays 6 h)", () => {
    expect(quoteOvertime(570, 500, 6)).toEqual({ workedMinutes: 570, paidMinutes: 360, capped: true, amount: 3000 });
  });
  it("does not cap at exactly the maximum", () => {
    expect(quoteOvertime(360, 500, 6)).toEqual({ workedMinutes: 360, paidMinutes: 360, capped: false, amount: 3000 });
  });
  it("supports half-hour maximums", () => {
    expect(quoteOvertime(400, 600, 6.5)).toEqual({ workedMinutes: 400, paidMinutes: 390, capped: true, amount: 3900 });
  });
});

describe("formatMinutes (mirror of overtime_duration_text)", () => {
  it("matches the database wording", () => {
    expect([45, 60, 90, 125, 120].map(formatMinutes).join(" | ")).toBe("45 min | 1 hr | 1 hr 30 min | 2 hrs 5 min | 2 hrs");
    expect(formatMinutes(0)).toBe("0 min");
  });
});

describe("wholeMinutesBetween", () => {
  it("counts whole minutes and never goes negative", () => {
    expect(wholeMinutesBetween("2026-03-10T18:00:00Z", "2026-03-10T19:30:59Z")).toBe(90);
    expect(wholeMinutesBetween("2026-03-10T19:00:00Z", "2026-03-10T18:00:00Z")).toBe(0);
  });
});

describe("validateOvertimeSettings", () => {
  it("accepts sensible values, including 0 (off)", () => {
    expect(validateOvertimeSettings({ ratePerHour: 500, maxHoursPerDay: 6 })).toBeNull();
    expect(validateOvertimeSettings({ ratePerHour: 0, maxHoursPerDay: 6 })).toBeNull();
    expect(validateOvertimeSettings({ ratePerHour: 250.5, maxHoursPerDay: 6.5 })).toBeNull();
  });
  it("rejects what the database rejects", () => {
    expect(validateOvertimeSettings({ ratePerHour: -1, maxHoursPerDay: 6 })).toMatch(/between KES 0/);
    expect(validateOvertimeSettings({ ratePerHour: 100_001, maxHoursPerDay: 6 })).toMatch(/between KES 0/);
    expect(validateOvertimeSettings({ ratePerHour: 500, maxHoursPerDay: 0 })).toMatch(/more than 0/);
    expect(validateOvertimeSettings({ ratePerHour: 500, maxHoursPerDay: 13 })).toMatch(/at most 12/);
    expect(validateOvertimeSettings({ ratePerHour: 500.123, maxHoursPerDay: 6 })).toMatch(/2 decimal/);
    expect(validateOvertimeSettings({ ratePerHour: 500, maxHoursPerDay: 6.25 })).toMatch(/1 decimal/);
    expect(validateOvertimeSettings({ ratePerHour: Number.NaN, maxHoursPerDay: 6 })).not.toBeNull();
  });
});

describe("normalizeClockTime", () => {
  it("accepts HH:MM and HH:MM:SS, rejects the rest", () => {
    expect(normalizeClockTime("21:00:00")).toBe("21:00");
    expect(normalizeClockTime("07:05")).toBe("07:05");
    expect(normalizeClockTime("24:00")).toBeNull();
    expect(normalizeClockTime("9:00")).toBeNull();
    expect(normalizeClockTime("")).toBeNull();
    expect(normalizeClockTime(null)).toBeNull();
  });
});

describe("Nairobi datetime-local conversion", () => {
  it("round-trips and uses UTC+3", () => {
    expect(nairobiLocalToIso("2026-03-10T22:30")).toBe("2026-03-10T19:30:00.000Z");
    expect(isoToNairobiLocal("2026-03-10T19:30:00.000Z")).toBe("2026-03-10T22:30");
    expect(isoToNairobiLocal(nairobiLocalToIso("2026-03-11T01:15")!)).toBe("2026-03-11T01:15");
  });
  it("rejects malformed input", () => {
    expect(nairobiLocalToIso("2026-03-10 22:30")).toBeNull();
    expect(nairobiLocalToIso("")).toBeNull();
  });
});
