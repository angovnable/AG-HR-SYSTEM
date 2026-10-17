import { describe, expect, it } from "vitest";
import { summarizeMonth } from "./month-summary";
import {
  buildPayslipModel,
  explainDeductionGroup,
  formatKes,
  formatPeriodLabel,
  formatShortDate,
  groupDeductions,
  reversedFootnote,
  truncate,
  groupOvertime,
  groupNightShifts,
  type RawDeduction,
} from "./payslip-model";

const late = (work_date: string, hours_late: number | null, amount: number): RawDeduction => ({
  work_date,
  deduction_type: "late",
  amount,
  hours_late,
  adjustment_reason: null,
});
const absent = (work_date: string, amount = 1000): RawDeduction => ({
  work_date,
  deduction_type: "absent",
  amount,
  hours_late: null,
  adjustment_reason: null,
});
const manual = (work_date: string, amount: number, reason: string | null): RawDeduction => ({
  work_date,
  deduction_type: "manual",
  amount,
  hours_late: null,
  adjustment_reason: reason,
});

describe("formatting", () => {
  it("formats money as KES with two decimals", () => {
    expect(formatKes(0)).toBe("KES 0.00");
    expect(formatKes(1234.5)).toBe("KES 1,234.50");
    expect(formatKes(50000)).toBe("KES 50,000.00");
  });

  it("formats period and short dates without timezone drift", () => {
    expect(formatPeriodLabel("2026-09")).toBe("September 2026");
    expect(formatPeriodLabel("2026-12")).toBe("December 2026");
    expect(formatShortDate("2026-09-12")).toBe("12 Sep");
    expect(formatShortDate("2026-01-01")).toBe("1 Jan");
  });

  it("truncates to the limit with an ellipsis and leaves short text alone", () => {
    expect(truncate("short")).toBe("short");
    const long = "a".repeat(60);
    const out = truncate(long);
    expect(out.length).toBeLessThanOrEqual(40);
    expect(out.endsWith("…")).toBe(true);
    expect(truncate("  lots   of   space  ")).toBe("lots of space");
  });
});

describe("groupDeductions", () => {
  it("groups late arrivals into one line with total hours and dates", () => {
    const groups = groupDeductions([
      late("2026-09-17", 2, 100),
      late("2026-09-03", 1, 50),
      late("2026-09-09", 2, 100),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].kind).toBe("late");
    expect(groups[0].label).toBe("Late arrivals × 3 (5 hrs total)");
    expect(groups[0].dateText).toBe("3 Sep, 9 Sep, 17 Sep");
    expect(groups[0].amount).toBe(250);
    expect(groups[0].count).toBe(3);
  });

  it("keeps zero-amount late arrivals (under one hour) in the count", () => {
    const [g] = groupDeductions([late("2026-09-02", 0, 0), late("2026-09-05", 0, 0)]);
    expect(g.label).toBe("Late arrivals × 2");
    expect(g.amount).toBe(0);
  });

  it("omits the hours total when any late row lacks hours (older snapshots)", () => {
    const [g] = groupDeductions([late("2026-09-02", 2, 100), late("2026-09-05", null, 50)]);
    expect(g.label).toBe("Late arrivals × 2");
    expect(g.hours).toBeNull();
  });

  it("puts a few absence dates in the label and many in small text", () => {
    const [one] = groupDeductions([absent("2026-09-12")]);
    expect(one.label).toBe("Absent × 1 (12 Sep)");
    expect(one.dateText).toBeNull();

    const [many] = groupDeductions([absent("2026-09-01"), absent("2026-09-02"), absent("2026-09-03"), absent("2026-09-04")]);
    expect(many.label).toBe("Absent × 4");
    expect(many.dateText).toBe("1 Sep, 2 Sep, 3 Sep, 4 Sep");
  });

  it("lists manual items one per line with the reason cut to ~40 characters", () => {
    const reason = "Damaged company laptop screen during an unauthorised off-site trip";
    const groups = groupDeductions([manual("2026-09-20", 3000, reason), manual("2026-09-08", 500, "Uniform")]);
    expect(groups.map((g) => g.kind)).toEqual(["manual", "manual"]);
    expect(groups[0].label).toBe("Manual: Uniform"); // sorted by date
    expect(groups[1].label.startsWith("Manual: Damaged company laptop")).toBe(true);
    expect(groups[1].label.length).toBeLessThanOrEqual("Manual: ".length + 40);
    expect(groups[1].fullReason).toBe(reason); // full text kept for the on-screen detail
  });

  it("handles a manual item with no reason", () => {
    const [g] = groupDeductions([manual("2026-09-08", 500, "  ")]);
    expect(g.label).toBe("Manual adjustment");
    expect(g.fullReason).toBeNull();
  });

  it("orders late, absent, manual, then other types", () => {
    const groups = groupDeductions([
      manual("2026-09-01", 100, "x"),
      absent("2026-09-02"),
      late("2026-09-03", 1, 50),
      { work_date: "2026-09-04", deduction_type: "penalty", amount: 20, hours_late: null, adjustment_reason: null },
    ]);
    expect(groups.map((g) => g.kind)).toEqual(["late", "absent", "manual", "other"]);
    expect(groups[3].label).toBe("Penalty × 1");
  });

  it("collapses very long date lists", () => {
    const dates = Array.from({ length: 11 }, (_, i) => `2026-09-${String(i + 1).padStart(2, "0")}`);
    const [g] = groupDeductions(dates.map((d) => late(d, 1, 50)));
    expect(g.dateText?.endsWith("+3 more")).toBe(true);
    expect(g.dates).toHaveLength(11);
  });
});

describe("buildPayslipModel", () => {
  const base = {
    period: "2026-09",
    baseSalary: 50000,
    reversedCount: 0,
    provisional: false,
  };

  it("computes earnings and net = base + bonuses − deductions", () => {
    const model = buildPayslipModel({
      ...base,
      bonuses: [
        { category: "performance", reason: "Q3 sales target", amount: 5000 },
        { category: "holiday", reason: "Mashujaa day shift", amount: 1500.5 },
      ],
      deductions: [late("2026-09-03", 2, 100), absent("2026-09-12", 2272.73)],
    });
    expect(model.totalBonuses).toBe(6500.5);
    expect(model.earnings).toBe(56500.5);
    expect(model.totalDeductions).toBe(2372.73);
    expect(model.netPay).toBe(54127.77);
    expect(model.bonuses[0].label).toBe("Performance — Q3 sales target");
    expect(model.periodLabel).toBe("September 2026");
  });

  it("sums in cents so float drift cannot reach the payslip", () => {
    const model = buildPayslipModel({
      ...base,
      baseSalary: 0,
      bonuses: [],
      deductions: [late("2026-09-01", 1, 0.1), late("2026-09-02", 1, 0.2)],
    });
    expect(model.totalDeductions).toBe(0.3);
    expect(model.netPay).toBe(-0.3);
  });

  it("prefers frozen snapshot totals for a closed month", () => {
    const model = buildPayslipModel({
      ...base,
      bonuses: [{ category: "other", reason: "x", amount: 100 }],
      deductions: [late("2026-09-03", 1, 50)],
      frozenTotals: { bonuses: 100, deductions: 50 },
    });
    expect(model.provisional).toBe(false);
    expect(model.netPay).toBe(50050);
  });

  it("flags a missing base salary", () => {
    const model = buildPayslipModel({ ...base, baseSalary: null, bonuses: [], deductions: [] });
    expect(model.hasSalary).toBe(false);
    expect(model.baseSalary).toBe(0);
  });

  it("falls back to the raw category for an unknown bonus category", () => {
    const model = buildPayslipModel({
      ...base,
      bonuses: [{ category: "referral", reason: "Brought a hire", amount: 100 }],
      deductions: [],
    });
    expect(model.bonuses[0].categoryLabel).toBe("Referral");
  });

  it("agrees with the 'This month' summary for the same rows", () => {
    const deductions = [late("2026-09-03", 2, 100), absent("2026-09-12", 2272.73), manual("2026-09-20", 500, "Uniform")];
    const bonuses = [{ category: "performance", reason: "Q3", amount: 5000 }];
    const model = buildPayslipModel({ ...base, provisional: true, bonuses, deductions });
    const summary = summarizeMonth({
      period: "2026-09",
      baseSalary: 50000,
      bonuses,
      deductions: deductions.map((d) => ({ amount: d.amount })),
    });
    expect(model.netPay).toBe(summary.net);
    expect(model.totalBonuses).toBe(summary.bonuses);
    expect(model.totalDeductions).toBe(summary.deductions);
  });
});

describe("reversed footnote", () => {
  it("is absent when nothing was reversed", () => {
    expect(reversedFootnote(0)).toBeNull();
  });
  it("reads naturally for one and several", () => {
    expect(reversedFootnote(1)).toBe("Reversed adjustments: 1 item was reversed and is not included above.");
    expect(reversedFootnote(3)).toBe("Reversed adjustments: 3 items were reversed and are not included above.");
  });
});

describe("Phase 28 deductions", () => {
  const phase28Late = (work_date: string, late_minutes: number, amount: number): RawDeduction => ({
    work_date,
    deduction_type: "late",
    amount,
    hours_late: null,
    adjustment_reason: null,
    late_minutes,
    converted_from_lateness: false,
  });
  const convertedAbsence = (work_date: string, late_minutes: number, amount: number): RawDeduction => ({
    work_date,
    deduction_type: "absent",
    amount,
    hours_late: null,
    adjustment_reason: null,
    late_minutes,
    converted_from_lateness: true,
  });

  it("totals raw minutes on new lateness rows instead of hours", () => {
    const [g] = groupDeductions([phase28Late("2026-09-02", 45, 75), phase28Late("2026-09-05", 10, 50)]);
    expect(g.label).toBe("Late arrivals × 2 (55 mins total)");
    expect(g.minutes).toBe(55);
    expect(g.hours).toBeNull();
    expect(g.amount).toBe(125);
    expect(explainDeductionGroup(g)).toMatch(/first-block/i);
  });

  it("keeps the legacy hours wording for old rows", () => {
    const [g] = groupDeductions([late("2026-09-02", 2, 100)]);
    expect(g.label).toContain("2 hrs total");
    expect(explainDeductionGroup(g)).toMatch(/per full hour/);
  });

  it("labels converted days separately from plain absences", () => {
    const groups = groupDeductions([
      absent("2026-09-12"),
      convertedAbsence("2026-09-14", 301, 1000),
    ]);
    expect(groups.map((g) => g.kind)).toEqual(["absent", "converted"]);
    expect(groups[0].label).toBe("Absent × 1 (12 Sep)");
    expect(groups[1].label).toBe("Absent day, converted from lateness × 1 (14 Sep)");
    expect(groups[1].amount).toBe(1000);
    expect(explainDeductionGroup(groups[1])).toMatch(/more than half/);
  });

  it("treats a snapshot line without the new keys as a plain absence", () => {
    const [g] = groupDeductions([{ work_date: "2026-09-12", deduction_type: "absent", amount: 1000, hours_late: null, adjustment_reason: null }]);
    expect(g.kind).toBe("absent");
  });
});

describe("explainDeductionGroup", () => {
  it("quotes the admin's full reason for manual items", () => {
    const [g] = groupDeductions([manual("2026-09-08", 500, "Unreturned access card")]);
    expect(explainDeductionGroup(g)).toContain("Unreturned access card");
  });
  it("explains absences", () => {
    const [g] = groupDeductions([absent("2026-09-12")]);
    expect(explainDeductionGroup(g)).toMatch(/no clock-in/i);
  });
});

describe("Phase 30 overtime", () => {
  const ot = [
    { work_date: "2026-03-13", minutes: 60, amount: 500 },
    { work_date: "2026-03-10", minutes: 90, amount: 750 },
  ];

  it("groups approved overtime into one line, oldest date first", () => {
    const g = groupOvertime(ot);
    expect(g).not.toBeNull();
    expect(g!.label).toBe("Overtime × 2 (2 hrs 30 min)");
    expect(g!.dates).toEqual(["2026-03-10", "2026-03-13"]);
    expect(g!.dateText).toBe("10 Mar, 13 Mar");
    expect(g!.minutes).toBe(150);
    expect(g!.amount).toBe(1250);
  });

  it("has no overtime line when there is none", () => {
    expect(groupOvertime([])).toBeNull();
    const m = buildPayslipModel({ period: "2026-03", baseSalary: 26000, deductions: [], bonuses: [], reversedCount: 0, provisional: true });
    expect(m.overtime).toBeNull();
    expect(m.totalOvertime).toBe(0);
    expect(m.earnings).toBe(26000);
  });

  it("earnings and net include overtime: net = base + bonuses + overtime − deductions", () => {
    const m = buildPayslipModel({
      period: "2026-03",
      baseSalary: 26000,
      deductions: [late("2026-03-05", null, 50)],
      bonuses: [{ category: "performance", reason: "Q1", amount: 500 }],
      overtime: ot,
      reversedCount: 0,
      provisional: true,
    });
    expect(m.totalOvertime).toBe(1250);
    expect(m.earnings).toBe(26000 + 500 + 1250);
    expect(m.netPay).toBe(26000 + 500 + 1250 - 50);
  });

  it("a closed month prefers the frozen overtime total", () => {
    const m = buildPayslipModel({
      period: "2026-03",
      baseSalary: 26000,
      deductions: [],
      bonuses: [],
      overtime: ot,
      reversedCount: 0,
      provisional: false,
      frozenTotals: { bonuses: 0, deductions: 0, overtime: 1250 },
    });
    expect(m.totalOvertime).toBe(1250);
    expect(m.netPay).toBe(27250);
  });

  it("a snapshot closed before Phase 30 (no frozen overtime) still adds up", () => {
    const m = buildPayslipModel({
      period: "2026-02",
      baseSalary: 26000,
      deductions: [],
      bonuses: [],
      reversedCount: 0,
      provisional: false,
      frozenTotals: { bonuses: 0, deductions: 0 },
    });
    expect(m.totalOvertime).toBe(0);
    expect(m.netPay).toBe(26000);
  });

  it("agrees with the 'This month' summary for the same rows", () => {
    const summary = summarizeMonth({
      period: "2026-03",
      baseSalary: 26000,
      bonuses: [],
      overtime: ot.map((o) => ({ amount: o.amount })),
      deductions: [{ amount: 50 }],
    });
    const model = buildPayslipModel({
      period: "2026-03",
      baseSalary: 26000,
      deductions: [late("2026-03-05", null, 50)],
      bonuses: [],
      overtime: ot,
      reversedCount: 0,
      provisional: true,
    });
    expect(model.netPay).toBe(summary.net);
  });
});

describe("Phase 31 night shifts", () => {
  const nights = [
    { work_date: "2026-10-17", amount: 2000 },
    { work_date: "2026-10-03", amount: 2000 },
  ];

  it("groups approved night shifts into one line, oldest date first", () => {
    const g = groupNightShifts(nights);
    expect(g).not.toBeNull();
    expect(g!.label).toBe("Night shift × 2");
    expect(g!.dates).toEqual(["2026-10-03", "2026-10-17"]);
    expect(g!.dateText).toBe("3 Oct, 17 Oct");
    expect(g!.amount).toBe(4000);
  });

  it("has no night-shift line when there is none", () => {
    expect(groupNightShifts([])).toBeNull();
    const m = buildPayslipModel({ period: "2026-10", baseSalary: 26000, deductions: [], bonuses: [], reversedCount: 0, provisional: true });
    expect(m.nightShift).toBeNull();
    expect(m.totalNightShift).toBe(0);
    expect(m.earnings).toBe(26000);
  });

  it("earnings and net include night shifts: net = base + bonuses + overtime + night − deductions", () => {
    const m = buildPayslipModel({
      period: "2026-10",
      baseSalary: 26000,
      deductions: [late("2026-10-05", null, 50)],
      bonuses: [{ category: "performance", reason: "Q3", amount: 500 }],
      overtime: [{ work_date: "2026-10-10", minutes: 90, amount: 750 }],
      nightShifts: nights,
      reversedCount: 0,
      provisional: true,
    });
    expect(m.totalNightShift).toBe(4000);
    expect(m.earnings).toBe(26000 + 500 + 750 + 4000);
    expect(m.netPay).toBe(26000 + 500 + 750 + 4000 - 50);
  });

  it("a closed month prefers the frozen night-shift total; one closed before Phase 31 still adds up", () => {
    const frozen = buildPayslipModel({
      period: "2026-10", baseSalary: 26000, deductions: [], bonuses: [], nightShifts: nights,
      reversedCount: 0, provisional: false,
      frozenTotals: { bonuses: 0, deductions: 0, overtime: 0, nightShift: 4000 },
    });
    expect(frozen.netPay).toBe(30000);
    const old = buildPayslipModel({
      period: "2026-09", baseSalary: 26000, deductions: [], bonuses: [],
      reversedCount: 0, provisional: false, frozenTotals: { bonuses: 0, deductions: 0 },
    });
    expect(old.totalNightShift).toBe(0);
    expect(old.netPay).toBe(26000);
  });

  it("agrees with the 'This month' summary for the same rows", () => {
    const summary = summarizeMonth({
      period: "2026-10", baseSalary: 26000, bonuses: [],
      nightShifts: nights.map((n) => ({ amount: n.amount })),
      deductions: [{ amount: 50 }],
    });
    const model = buildPayslipModel({
      period: "2026-10", baseSalary: 26000, deductions: [late("2026-10-05", null, 50)], bonuses: [],
      nightShifts: nights, reversedCount: 0, provisional: true,
    });
    expect(model.netPay).toBe(summary.net);
  });
});
