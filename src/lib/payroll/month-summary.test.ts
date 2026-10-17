import { describe, expect, it } from "vitest";
import { summarizeMonth } from "./month-summary";

describe("summarizeMonth", () => {
  it("net = base + bonuses − deductions, ignoring reversed rows", () => {
    const s = summarizeMonth({
      period: "2026-10",
      baseSalary: 50000,
      bonuses: [{ amount: 1500.5 }, { amount: 200, is_reversed: true }],
      deductions: [{ amount: "300" }, { amount: 50, is_reversed: true }, { amount: 0 }],
    });
    expect(s.bonuses).toBe(1500.5);
    expect(s.deductions).toBe(300);
    expect(s.net).toBe(51200.5);
    expect(s.bonusCount).toBe(1);
    expect(s.deductionCount).toBe(2);
  });

  it("sums in cents so float drift cannot reach the card", () => {
    const s = summarizeMonth({
      period: "2026-10",
      baseSalary: 0,
      bonuses: [{ amount: 0.1 }, { amount: 0.2 }],
      deductions: [],
    });
    expect(s.bonuses).toBe(0.3);
    expect(s.net).toBe(0.3);
  });

  it("has no net when the base salary is not set", () => {
    const s = summarizeMonth({ period: "2026-10", baseSalary: null, bonuses: [{ amount: 100 }], deductions: [] });
    expect(s.hasSalary).toBe(false);
    expect(s.net).toBeNull();
    expect(s.bonuses).toBe(100);
  });

  it("counts deductions that are absent days converted from lateness", () => {
    const s = summarizeMonth({
      period: "2026-10",
      baseSalary: 26000,
      bonuses: [],
      deductions: [
        { amount: 1000, converted_from_lateness: true },
        { amount: 75, converted_from_lateness: false },
        { amount: 1000, converted_from_lateness: true, is_reversed: true },
      ],
    });
    expect(s.deductionCount).toBe(2);
    expect(s.convertedCount).toBe(1);
  });

  it("adds approved overtime to net and ignores reversed overtime (Phase 30)", () => {
    const s = summarizeMonth({
      period: "2026-03",
      baseSalary: 26000,
      bonuses: [{ amount: 500 }],
      overtime: [{ amount: 750 }, { amount: 667 }, { amount: 500, is_reversed: true }],
      deductions: [{ amount: 100 }],
    });
    expect(s.overtime).toBe(1417);
    expect(s.overtimeCount).toBe(2);
    expect(s.net).toBe(26000 + 500 + 1417 - 100);
  });

  it("has no overtime when none is passed (older callers)", () => {
    const s = summarizeMonth({ period: "2026-03", baseSalary: 26000, bonuses: [], deductions: [] });
    expect(s.overtime).toBe(0);
    expect(s.overtimeCount).toBe(0);
    expect(s.net).toBe(26000);
  });

  it("adds approved night shifts to net and ignores reversed ones (Phase 31)", () => {
    const s = summarizeMonth({
      period: "2026-10",
      baseSalary: 26000,
      bonuses: [],
      overtime: [{ amount: 750 }],
      nightShifts: [{ amount: 2000 }, { amount: 2000 }, { amount: 2000, is_reversed: true }],
      deductions: [{ amount: 100 }],
    });
    expect(s.nightShift).toBe(4000);
    expect(s.nightShiftCount).toBe(2);
    expect(s.net).toBe(26000 + 750 + 4000 - 100);
  });

  it("has no night shifts when none are passed (older callers)", () => {
    const s = summarizeMonth({ period: "2026-10", baseSalary: 26000, bonuses: [], deductions: [] });
    expect(s.nightShift).toBe(0);
    expect(s.nightShiftCount).toBe(0);
  });
});
