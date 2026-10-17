import { describe, expect, it } from "vitest";
import {
  addDays,
  approvableFrom,
  canApprove,
  canWithdraw,
  formatShiftSpan,
  nightShiftLabel,
  validateNightShiftSettings,
  validateShiftDate,
} from "./calc";

describe("night-shift dates", () => {
  it("adds days across month and year ends", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("shows the two calendar dates a night spans", () => {
    expect(formatShiftSpan("2026-10-17")).toBe("Sat 17 Oct → Sun 18 Oct");
  });

  it("can be approved only once the shift date has passed", () => {
    expect(canApprove("2026-10-17", "2026-10-17")).toBe(false);
    expect(canApprove("2026-10-17", "2026-10-18")).toBe(true);
    expect(approvableFrom("2026-10-17")).toBe("2026-10-18");
  });

  it("can be withdrawn until the shift date begins", () => {
    expect(canWithdraw("2026-10-17", "2026-10-17")).toBe(true);
    expect(canWithdraw("2026-10-17", "2026-10-18")).toBe(false);
  });
});

describe("validateShiftDate", () => {
  const today = "2026-10-17";
  it("an employee applies for today or later, up to 60 days ahead", () => {
    expect(validateShiftDate("2026-10-17", today, true)).toBeNull();
    expect(validateShiftDate("2026-12-16", today, true)).toBeNull();
    expect(validateShiftDate("2026-10-16", today, true)).toMatch(/on or before the day it starts/);
    expect(validateShiftDate("2026-12-17", today, true)).toMatch(/60 days ahead/);
  });
  it("an admin may record up to 31 days back", () => {
    expect(validateShiftDate("2026-09-16", today, false)).toBeNull();
    expect(validateShiftDate("2026-09-15", today, false)).toMatch(/last 31 days/);
  });
  it("rejects a malformed date", () => {
    expect(validateShiftDate("", today, true)).toMatch(/Choose the date/);
  });
});

describe("validateNightShiftSettings", () => {
  it("accepts 0 (off), a normal amount, and an evening window", () => {
    expect(validateNightShiftSettings({ amount: 0, windowStart: "18:00" })).toBeNull();
    expect(validateNightShiftSettings({ amount: 2000.5, windowStart: "12:00" })).toBeNull();
  });
  it("rejects bad amounts and windows", () => {
    expect(validateNightShiftSettings({ amount: -1, windowStart: "18:00" })).toMatch(/between KES 0/);
    expect(validateNightShiftSettings({ amount: 100001, windowStart: "18:00" })).toMatch(/between KES 0/);
    expect(validateNightShiftSettings({ amount: 10.123, windowStart: "18:00" })).toMatch(/2 decimal/);
    expect(validateNightShiftSettings({ amount: 100, windowStart: "11:59" })).toMatch(/12:00 or later/);
    expect(validateNightShiftSettings({ amount: 100, windowStart: "6pm" })).toMatch(/time/);
  });
  it("labels the payslip line", () => {
    expect(nightShiftLabel(3)).toBe("Night shift × 3");
  });
});
