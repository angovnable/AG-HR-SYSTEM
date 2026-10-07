import { describe, expect, it } from "vitest";
import {
  LEAVE_TYPE_KEYS,
  LOW_BALANCE_DAYS,
  approvalPreview,
  balanceStatus,
  compareLeaveTypes,
  closureShortfalls,
  computeRemaining,
  daysInYear,
  firstShortfall,
  formatDays,
  leaveBalancesCsv,
  leaveTypeOrder,
  prorateAllowance,
  workingDaysByYear,
} from "./balance";

const MON_SAT = [1, 2, 3, 4, 5, 6];
const MON_FRI = [1, 2, 3, 4, 5];

describe("computeRemaining", () => {
  it("is allowance + adjustments - approved - pending", () => {
    expect(computeRemaining({ allowance: 21, adjustments: 3, approved: 10, pending: 4, isUnlimited: false })).toBe(10);
  });
  it("counts pending so two pending requests cannot both fit", () => {
    const one = computeRemaining({ allowance: 5, adjustments: 0, approved: 0, pending: 4, isUnlimited: false });
    expect(one).toBe(1);
    // a second 4-day request needs 4 but only 1 remains
    expect(firstShortfall(new Map([[2026, 4]]), new Map([[2026, one]]))).toEqual({ year: 2026, needed: 4, remaining: 1 });
  });
  it("handles negative adjustments and half days without float drift", () => {
    expect(computeRemaining({ allowance: 10.5, adjustments: -0.5, approved: 0.1, pending: 0.2, isUnlimited: false })).toBe(9.7);
  });
  it("is null for an unlimited type", () => {
    expect(computeRemaining({ allowance: 0, adjustments: 0, approved: 99, pending: 0, isUnlimited: true })).toBeNull();
  });
});

describe("balanceStatus", () => {
  it("classifies unlimited, over, low and ok", () => {
    expect(balanceStatus(null)).toBe("unlimited");
    expect(balanceStatus(-0.5)).toBe("over");
    expect(balanceStatus(0)).toBe("low");
    expect(balanceStatus(LOW_BALANCE_DAYS)).toBe("low");
    expect(balanceStatus(LOW_BALANCE_DAYS + 0.5)).toBe("ok");
  });
});

describe("formatDays", () => {
  it("drops a trailing .0", () => {
    expect(formatDays(21)).toBe("21");
    expect(formatDays(1.5)).toBe("1.5");
    expect(formatDays(0)).toBe("0");
    expect(formatDays(-2)).toBe("-2");
  });
});

describe("prorateAllowance", () => {
  it("gives the full entitlement with no start date or a start on/before 1 Jan", () => {
    expect(prorateAllowance(21, null, 2026)).toBe(21);
    expect(prorateAllowance(21, "2026-01-01", 2026)).toBe(21);
    expect(prorateAllowance(21, "2019-06-15", 2026)).toBe(21);
  });
  it("gives zero for a start after the year", () => {
    expect(prorateAllowance(21, "2027-01-01", 2026)).toBe(0);
  });
  it("pro-rates from the start date, inclusive, to the nearest half day", () => {
    // 1 Jul 2026 -> 184 days left of 365: 21 * 184/365 = 10.586 -> 10.5
    expect(prorateAllowance(21, "2026-07-01", 2026)).toBe(10.5);
    // 2 Jan 2026 -> 364/365: 20.94 -> 21
    expect(prorateAllowance(21, "2026-01-02", 2026)).toBe(21);
    // 31 Dec 2026 -> 1/365: 0.0575 -> 0
    expect(prorateAllowance(21, "2026-12-31", 2026)).toBe(0);
  });
  it("rounds an exact quarter-day tie upwards (nearest half, halves up)", () => {
    // 14 days over 365-day year, start 17 Dec 2026 -> 15 days left: 14*15/365 = 0.575 -> 0.5
    expect(prorateAllowance(14, "2026-12-17", 2026)).toBe(0.5);
    // 3 days, start 2 Jul 2026 (183 left): 3*183/365 = 1.504 -> 1.5
    expect(prorateAllowance(3, "2026-07-02", 2026)).toBe(1.5);
  });
  it("uses 366 days in a leap year", () => {
    expect(daysInYear(2028)).toBe(366);
    // 1 Jul 2028 -> 184 days left of 366: 21*184/366 = 10.557 -> 10.5
    expect(prorateAllowance(21, "2028-07-01", 2028)).toBe(10.5);
  });
});

describe("workingDaysByYear (year-end split)", () => {
  it("counts a request inside one year entirely in that year", () => {
    const m = workingDaysByYear("2026-03-02", "2026-03-06", MON_FRI); // Mon-Fri
    expect([...m.entries()]).toEqual([[2026, 5]]);
  });
  it("splits a year-end-spanning request across both years", () => {
    // Tue 29 Dec 2026 .. Mon 4 Jan 2027, Mon-Fri working week
    const m = workingDaysByYear("2026-12-29", "2027-01-04", MON_FRI);
    expect(m.get(2026)).toBe(3); // Tue 29, Wed 30, Thu 31
    expect(m.get(2027)).toBe(2); // Mon 4... plus Fri 1 => Fri 1, Mon 4
    expect((m.get(2026) ?? 0) + (m.get(2027) ?? 0)).toBe(5);
  });
  it("respects the organisation's working days", () => {
    const m = workingDaysByYear("2026-12-28", "2026-12-28", MON_SAT);
    expect(m.get(2026)).toBe(1);
    expect(workingDaysByYear("2026-12-27", "2026-12-27", MON_SAT).get(2026)).toBe(0); // Sunday
  });
  it("returns nothing for an invalid or reversed range", () => {
    expect(workingDaysByYear("2026-05-02", "2026-05-01", MON_FRI).size).toBe(0);
    expect(workingDaysByYear("", "", MON_FRI).size).toBe(0);
  });
});

describe("firstShortfall", () => {
  it("returns null when every year fits", () => {
    expect(firstShortfall(new Map([[2026, 3]]), new Map([[2026, 3]]))).toBeNull();
  });
  it("reports the earliest year that does not fit", () => {
    const need = new Map([[2026, 3], [2027, 2]]);
    const remaining = new Map<number, number | null>([[2026, 10], [2027, 1]]);
    expect(firstShortfall(need, remaining)).toEqual({ year: 2027, needed: 2, remaining: 1 });
  });
  it("never reports a negative remaining", () => {
    expect(firstShortfall(new Map([[2026, 1]]), new Map([[2026, -2]]))).toEqual({ year: 2026, needed: 1, remaining: 0 });
  });
  it("skips unlimited types, unknown years and zero-day years", () => {
    expect(firstShortfall(new Map([[2026, 99]]), new Map([[2026, null]]))).toBeNull();
    expect(firstShortfall(new Map([[2030, 99]]), new Map())).toBeNull();
    expect(firstShortfall(new Map([[2026, 0]]), new Map([[2026, 0]]))).toBeNull();
  });
});

describe("leaveBalancesCsv", () => {
  it("writes one row per employee/type using the shared figures and escapes commas", () => {
    const csv = leaveBalancesCsv(2026, [
      {
        employeeId: "1",
        employeeName: "Mwangi, Jane",
        department: "Sales",
        leaveTypeId: "a",
        leaveTypeName: "Annual",
        isUnlimited: false,
        allowance: 21,
        override: false,
        adjustments: 2,
        approved: 10,
        pending: 1.5,
        closureDays: 6,
        remaining: 5.5,
      },
      {
        employeeId: "2",
        employeeName: "Otieno",
        department: "Unassigned",
        leaveTypeId: "b",
        leaveTypeName: "Unpaid",
        isUnlimited: true,
        allowance: 0,
        override: false,
        adjustments: 0,
        approved: 5,
        pending: 0,
        closureDays: 0,
        remaining: null,
      },
    ]);
    const lines = csv.split("\n");
    expect(lines[0]).toBe("Year,Employee,Department,Leave type,Allowance,Override,Adjustments,Used,Pending,Company closure,Remaining,Status");
    expect(lines[1]).toBe('2026,"Mwangi, Jane",Sales,Annual,21,No,2,10,1.5,6,5.5,OK');
    expect(lines[2]).toBe("2026,Otieno,Unassigned,Unpaid,No limit,No,0,5,0,0,No limit,No limit");
  });
});

describe("fixed leave types (Phase 27)", () => {
  it("lists exactly Annual, Sick, Emergency in that order", () => {
    expect([...LEAVE_TYPE_KEYS]).toEqual(["annual", "sick", "emergency"]);
    expect(leaveTypeOrder("annual")).toBe(0);
    expect(leaveTypeOrder("emergency")).toBe(2);
  });

  it("sorts by the fixed order, not alphabetically, and puts archived legacy types last", () => {
    const rows = [
      { typeKey: "sick", name: "Sick" },
      { typeKey: null, name: "Compassionate" },
      { typeKey: "emergency", name: "Emergency" },
      { typeKey: "annual", name: "Annual" },
    ];
    expect(rows.sort(compareLeaveTypes).map((r) => r.name)).toEqual(["Annual", "Sick", "Emergency", "Compassionate"]);
  });
});

describe("approvalPreview", () => {
  it("shows the balance with and without the pending request", () => {
    // 21 allowance, 3 pending => 18 remaining. Approving keeps 18; rejecting returns to 21.
    const lines = approvalPreview(new Map([[2026, 3]]), new Map<number, number | null>([[2026, 18]]));
    expect(lines).toEqual([{ year: 2026, needed: 3, before: 21, after: 18 }]);
  });

  it("splits a request that spans year-end", () => {
    const need = workingDaysByYear("2025-12-29", "2026-01-03", MON_SAT);
    const lines = approvalPreview(need, new Map<number, number | null>([[2025, 2], [2026, 15]]));
    expect(lines).toEqual([
      { year: 2025, needed: 3, before: 5, after: 2 },
      { year: 2026, needed: 3, before: 18, after: 15 },
    ]);
  });

  it("leaves out unlimited types and years with no known balance", () => {
    expect(approvalPreview(new Map([[2026, 2]]), new Map<number, number | null>([[2026, null]]))).toEqual([]);
    expect(approvalPreview(new Map([[2026, 2]]), new Map())).toEqual([]);
  });

  it("does not drift on half days", () => {
    expect(approvalPreview(new Map([[2026, 0.5]]), new Map<number, number | null>([[2026, 10.1]]))).toEqual([
      { year: 2026, needed: 0.5, before: 10.6, after: 10.1 },
    ]);
  });
});

describe("company closure days (Phase 29)", () => {
  it("are subtracted from the balance: 21 - 6 closure = 15", () => {
    expect(computeRemaining({ allowance: 21, adjustments: 0, approved: 0, pending: 0, closureDays: 6, isUnlimited: false })).toBe(15);
  });

  it("combine with approved and pending days", () => {
    expect(computeRemaining({ allowance: 21, adjustments: 2, approved: 5, pending: 1.5, closureDays: 6, isUnlimited: false })).toBe(10.5);
  });

  it("default to zero, so existing callers are unchanged", () => {
    expect(computeRemaining({ allowance: 21, adjustments: 0, approved: 1, pending: 0, isUnlimited: false })).toBe(20);
  });

  it("can take a balance below zero (a shortfall the admin adjusts)", () => {
    expect(computeRemaining({ allowance: 0, adjustments: 0, approved: 0, pending: 0, closureDays: 3, isUnlimited: false })).toBe(-3);
  });

  it("an unlimited type has no balance even with closure days", () => {
    expect(computeRemaining({ allowance: 0, adjustments: 0, approved: 0, pending: 0, closureDays: 3, isUnlimited: true })).toBeNull();
  });
});

describe("workingDaysByYear with closure dates excluded (Phase 29)", () => {
  const MON_SAT = [1, 2, 3, 4, 5, 6];

  it("does not count a closure date a second time as leave", () => {
    // 22-24 Dec 2025 is Mon-Wed: 3 working days, 2 of them closure days.
    const closure = new Set(["2025-12-23", "2025-12-24"]);
    expect(workingDaysByYear("2025-12-22", "2025-12-24", MON_SAT, closure).get(2025)).toBe(1);
    expect(workingDaysByYear("2025-12-22", "2025-12-24", MON_SAT).get(2025)).toBe(3);
  });

  it("splits by year and only subtracts dates inside each year's slice", () => {
    const closure = new Set(["2025-12-31", "2026-01-02"]);
    const byYear = workingDaysByYear("2025-12-30", "2026-01-03", MON_SAT, closure);
    // 30, 31 Dec -> 2 minus 1; 1, 2, 3 Jan (Thu, Fri, Sat) -> 3 minus 1
    expect(byYear.get(2025)).toBe(1);
    expect(byYear.get(2026)).toBe(2);
  });

  it("never goes below zero", () => {
    expect(workingDaysByYear("2026-03-04", "2026-03-04", MON_SAT, new Set(["2026-03-04", "2026-03-04"])).get(2026)).toBe(0);
  });
});

describe("closureShortfalls", () => {
  const row = (over: Partial<Parameters<typeof closureShortfalls>[0][number]>) => ({
    employeeId: "1",
    employeeName: "A",
    department: "Sales",
    leaveTypeId: "t",
    leaveTypeName: "Annual",
    isUnlimited: false,
    allowance: 21,
    override: false,
    adjustments: 0,
    approved: 0,
    pending: 0,
    closureDays: 6,
    remaining: 15,
    ...over,
  });

  it("lists only people pushed below zero by closure days, worst first", () => {
    const list = closureShortfalls([
      row({ employeeId: "1", employeeName: "Fine", remaining: 15 }),
      row({ employeeId: "2", employeeName: "Short", remaining: -3 }),
      row({ employeeId: "3", employeeName: "Shorter", remaining: -4.5 }),
      row({ employeeId: "4", employeeName: "Over, but no closure", closureDays: 0, remaining: -2 }),
      row({ employeeId: "5", employeeName: "Unlimited", isUnlimited: true, remaining: null }),
    ]);
    expect(list.map((r) => [r.employeeName, r.shortBy])).toEqual([
      ["Shorter", 4.5],
      ["Short", 3],
    ]);
  });
});
