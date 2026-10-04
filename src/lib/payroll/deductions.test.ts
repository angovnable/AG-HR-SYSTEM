import { describe, expect, it } from "vitest";
import {
  DEFAULT_LATENESS_RULE,
  calculateAbsenceDeduction,
  calculateLatenessDeduction,
} from "./deductions";

// Every case below is mirrored in supabase/tests/phase28a_lateness.test.sql against
// public.calc_lateness_charge(). If one side changes, change both.

describe("calculateLatenessDeduction — the confirmed table (KES 50 per 30 min)", () => {
  const table: Array<[number, number]> = [
    [10, 50],
    [30, 50],
    [31, 52],
    [45, 75],
    [60, 100],
    [90, 150],
  ];
  it.each(table)("%i minutes late = KES %i", (minutes, expected) => {
    expect(calculateLatenessDeduction(minutes, DEFAULT_LATENESS_RULE)).toEqual({
      amount: expected,
      latenessAmount: expected,
      convertedToAbsence: false,
    });
  });

  it("defaults are 30 minutes / KES 50", () => {
    expect(DEFAULT_LATENESS_RULE).toEqual({ blockMinutes: 30, blockAmountKes: 50 });
  });

  it("1 minute is still the flat first block", () => {
    expect(calculateLatenessDeduction(1, DEFAULT_LATENESS_RULE).amount).toBe(50);
  });

  it("0 or negative minutes = not late = nothing", () => {
    expect(calculateLatenessDeduction(0, DEFAULT_LATENESS_RULE)).toEqual({ amount: 0, latenessAmount: 0, convertedToAbsence: false });
    expect(calculateLatenessDeduction(-5, DEFAULT_LATENESS_RULE)).toEqual({ amount: 0, latenessAmount: 0, convertedToAbsence: false });
  });
});

describe("calculateLatenessDeduction — other settings (rate is derived, never stored)", () => {
  const rule = { blockMinutes: 20, blockAmountKes: 40 }; // 2 per minute
  it("flat inside the block, per-minute after it", () => {
    expect(calculateLatenessDeduction(20, rule).amount).toBe(40);
    expect(calculateLatenessDeduction(21, rule).amount).toBe(42);
    expect(calculateLatenessDeduction(40, rule).amount).toBe(80);
  });

  it("rounds to the nearest shilling: 46 min at 100 per 45 = 102", () => {
    expect(calculateLatenessDeduction(46, { blockMinutes: 45, blockAmountKes: 100 }).amount).toBe(102);
  });

  it("rounds exact halves up: 3 min at 50 per 2 = 75, 5 min at 1 per 2 = 2.5 -> 3", () => {
    expect(calculateLatenessDeduction(3, { blockMinutes: 2, blockAmountKes: 50 }).amount).toBe(75);
    expect(calculateLatenessDeduction(5, { blockMinutes: 2, blockAmountKes: 1 }).amount).toBe(3);
  });

  it("rejects an invalid rule instead of guessing", () => {
    expect(() => calculateLatenessDeduction(10, { blockMinutes: 0, blockAmountKes: 50 })).toThrow(/first-block length/);
    expect(() => calculateLatenessDeduction(10, { blockMinutes: 30, blockAmountKes: -1 })).toThrow(/first-block amount/);
  });
});

describe("calculateLatenessDeduction — daily cap (salary 26,000 / 26 days = daily wage 1,000)", () => {
  const wage = calculateAbsenceDeduction(26000, 26);

  it("the daily wage is 1,000", () => {
    expect(wage).toBe(1000);
  });

  it("300 minutes = KES 500 lateness, not converted", () => {
    expect(calculateLatenessDeduction(300, DEFAULT_LATENESS_RULE, wage)).toEqual({
      amount: 500,
      latenessAmount: 500,
      convertedToAbsence: false,
    });
  });

  it("301 minutes exceeds half a day -> KES 1,000 absence (lateness would have been 502)", () => {
    expect(calculateLatenessDeduction(301, DEFAULT_LATENESS_RULE, wage)).toEqual({
      amount: 1000,
      latenessAmount: 502,
      convertedToAbsence: true,
    });
  });

  it("exactly half a day is not converted (strictly more than half)", () => {
    expect(calculateLatenessDeduction(300, DEFAULT_LATENESS_RULE, 1000).convertedToAbsence).toBe(false);
  });

  it("no daily wage supplied = no cap", () => {
    expect(calculateLatenessDeduction(10000, DEFAULT_LATENESS_RULE, null)).toEqual({
      amount: 16667,
      latenessAmount: 16667,
      convertedToAbsence: false,
    });
    expect(calculateLatenessDeduction(10000, DEFAULT_LATENESS_RULE).convertedToAbsence).toBe(false);
  });
});

describe("calculateLatenessDeduction — very low salary (even the first block exceeds half a day)", () => {
  it("daily wage 60: 1 minute late -> flat 50 > 30 -> a full absent day of 60", () => {
    expect(calculateLatenessDeduction(1, DEFAULT_LATENESS_RULE, 60)).toEqual({
      amount: 60,
      latenessAmount: 50,
      convertedToAbsence: true,
    });
  });

  it("daily wage 99: 50 > 49.5 -> converted; daily wage 100: 50 = half -> not converted", () => {
    expect(calculateLatenessDeduction(10, DEFAULT_LATENESS_RULE, 99).convertedToAbsence).toBe(true);
    expect(calculateLatenessDeduction(10, DEFAULT_LATENESS_RULE, 100).convertedToAbsence).toBe(false);
  });

  it("zero daily wage: converted, charges 0", () => {
    expect(calculateLatenessDeduction(10, DEFAULT_LATENESS_RULE, 0)).toEqual({
      amount: 0,
      latenessAmount: 50,
      convertedToAbsence: true,
    });
  });

  it("salary 2,500 / 26 days = daily wage 96.15; 20 minutes late converts to KES 96.15 (same as the SQL end-to-end case)", () => {
    const wage = calculateAbsenceDeduction(2500, 26);
    expect(wage).toBe(96.15);
    expect(calculateLatenessDeduction(20, DEFAULT_LATENESS_RULE, wage)).toEqual({
      amount: 96.15,
      latenessAmount: 50,
      convertedToAbsence: true,
    });
  });
});

describe("calculateAbsenceDeduction", () => {
  it("divides base salary by working days per month", () => {
    expect(calculateAbsenceDeduction(26000, 26)).toBe(1000);
  });

  it("rounds to 2 decimal places", () => {
    expect(calculateAbsenceDeduction(30000, 22)).toBe(1363.64);
  });

  it("returns 0 for a misconfigured (zero) working-days-per-month rather than throwing", () => {
    expect(calculateAbsenceDeduction(30000, 0)).toBe(0);
  });
});
