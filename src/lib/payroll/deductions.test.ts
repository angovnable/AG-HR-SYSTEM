import { describe, expect, it } from "vitest";
import { calculateAbsenceDeduction, calculateLateDeduction } from "./deductions";

describe("calculateLateDeduction", () => {
  // These three cases are the SRS's own worked examples for FR-PAY-02 —
  // if these ever fail, the formula has drifted from the confirmed spec.
  it("65 minutes after start = 1 full hour late = KES 50", () => {
    expect(calculateLateDeduction(65, 50)).toEqual({ hoursLate: 1, amount: 50 });
  });

  it("130 minutes after start = 2 full hours late = KES 100", () => {
    expect(calculateLateDeduction(130, 50)).toEqual({ hoursLate: 2, amount: 100 });
  });

  it("a fractional hour past start rounds down to 0 (no deduction yet)", () => {
    // e.g. 45 minutes after start — past a 10-min grace and "late" for
    // attendance purposes, but under a full hour, so KES 0 by FR-PAY-02.
    expect(calculateLateDeduction(45, 50)).toEqual({ hoursLate: 0, amount: 0 });
  });

  it("exactly 60 minutes is exactly 1 full hour", () => {
    expect(calculateLateDeduction(60, 50)).toEqual({ hoursLate: 1, amount: 50 });
  });

  it("respects a configurable rate", () => {
    expect(calculateLateDeduction(125, 75)).toEqual({ hoursLate: 2, amount: 150 });
  });

  it("never goes negative for an early/on-time arrival", () => {
    expect(calculateLateDeduction(-5, 50)).toEqual({ hoursLate: 0, amount: 0 });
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
