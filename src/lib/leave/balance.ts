import { countWorkingDaysInRange } from "./working-days";

/**
 * Phase 25 (FR-LBL-01 .. FR-LBL-08) — the TypeScript mirror of the leave
 * balance rules in 0026_leave_allowances.sql. The database trigger is the
 * real guard; these functions exist so the request form can warn early and so
 * every figure on screen is worded and rounded the same way.
 *
 * ONE definition, used everywhere:
 *
 *     remaining = allowance + adjustments - approved - pending - closure days
 *
 * Pending counts so two simultaneous requests cannot together exceed the limit.
 * Closure days (Phase 29, 0030) are the working days the company was closed,
 * charged to ANNUAL leave only; they are 0 for every other type.
 */

/** A balance at or below this many days (but not over) is highlighted as low. */
export const LOW_BALANCE_DAYS = 3;

export type BalanceFigures = {
  allowance: number;
  adjustments: number;
  approved: number;
  pending: number;
  isUnlimited: boolean;
  /** Phase 29: company-closure days charged to this (Annual) balance. Defaults to 0. */
  closureDays?: number;
};

export type BalanceStatus = "unlimited" | "over" | "low" | "ok";

/** remaining = allowance + adjustments - approved - pending - closure days; null for an unlimited type. */
export function computeRemaining(b: BalanceFigures): number | null {
  if (b.isUnlimited) return null;
  // Halves only ever appear in tenths, so work in integer tenths to avoid float drift.
  const tenths =
    Math.round(b.allowance * 10) +
    Math.round(b.adjustments * 10) -
    Math.round(b.approved * 10) -
    Math.round(b.pending * 10) -
    Math.round((b.closureDays ?? 0) * 10);
  return tenths / 10;
}

export function balanceStatus(remaining: number | null): BalanceStatus {
  if (remaining === null) return "unlimited";
  if (remaining < 0) return "over";
  if (remaining <= LOW_BALANCE_DAYS) return "low";
  return "ok";
}

/** Days printed without a trailing ".0": 21 -> "21", 1.5 -> "1.5". */
export function formatDays(days: number): string {
  return Number.isInteger(days) ? String(days) : days.toFixed(1).replace(/\.0$/, "");
}

export function daysInYear(year: number): number {
  return (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / 86_400_000;
}

/**
 * Allowance for a worker who starts mid-year, pro-rated from the start date
 * and rounded to the NEAREST HALF DAY (halves round up). Integer arithmetic
 * only so it matches leave_prorated_days() in SQL exactly.
 *
 *  - no start date, or started on/before 1 Jan of `year`: the full entitlement
 *  - starts after the year: 0
 */
export function prorateAllowance(entitlement: number, startDate: string | null, year: number): number {
  if (!startDate) return entitlement;
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  if (startDate <= yearStart) return entitlement;
  if (startDate > yearEnd) return 0;

  const remainingDays = Math.round((Date.parse(`${yearEnd}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000) + 1;
  const numerator = Math.round(entitlement * 10) * remainingDays * 2;
  const denominator = daysInYear(year) * 10;
  return Math.floor((2 * numerator + denominator) / (2 * denominator)) / 2;
}

/**
 * Working days of [start, end] falling in each calendar year it touches —
 * the year-end split (a 29 Dec–3 Jan request is counted in BOTH years).
 *
 * `excludeDates` (Phase 29): dates already charged as company-closure days for
 * this employee (closure_charge_dates() in 0030). They are not counted a
 * second time as leave, exactly as leave_days_in_year() does in the database.
 */
export function workingDaysByYear(
  start: string,
  end: string,
  workingDaysOfWeek: number[],
  excludeDates?: ReadonlySet<string>,
): Map<number, number> {
  const result = new Map<number, number>();
  if (!start || !end || end < start) return result;
  const firstYear = Number(start.slice(0, 4));
  const lastYear = Number(end.slice(0, 4));
  for (let year = firstYear; year <= lastYear; year += 1) {
    const from = start > `${year}-01-01` ? start : `${year}-01-01`;
    const to = end < `${year}-12-31` ? end : `${year}-12-31`;
    let days = countWorkingDaysInRange(from, to, workingDaysOfWeek);
    if (excludeDates && excludeDates.size > 0) {
      for (const date of excludeDates) {
        // closure dates are working days by construction, so they were inside the count
        if (date >= from && date <= to) days -= 1;
      }
    }
    result.set(year, Math.max(days, 0));
  }
  return result;
}

export type YearShortfall = { year: number; needed: number; remaining: number };

/**
 * Early warning for the request form: the first year in which the request
 * needs more days than remain, or null if it fits. `remainingByYear` has null
 * for an unlimited type; a year with no entry is skipped (the database still
 * checks it).
 */
export function firstShortfall(
  needByYear: Map<number, number>,
  remainingByYear: Map<number, number | null>,
): YearShortfall | null {
  for (const [year, needed] of [...needByYear.entries()].sort(([a], [b]) => a - b)) {
    if (needed === 0) continue;
    const remaining = remainingByYear.get(year);
    if (remaining === undefined || remaining === null) continue;
    if (remaining < needed) return { year, needed, remaining: Math.max(remaining, 0) };
  }
  return null;
}

/**
 * Phase 27 (FR-LTY-01) — the three fixed leave types, in the order every screen
 * lists them. `leave_types.type_key` is the stable identifier (0027); features
 * that need one type (Phase 29 charges closures to Annual) match on it, never
 * on the display name.
 */
export const LEAVE_TYPE_KEYS = ["annual", "sick", "emergency"] as const;
export type LeaveTypeKey = (typeof LEAVE_TYPE_KEYS)[number];

/** Position of a type in the fixed order; anything unknown (archived legacy) sorts last. */
export function leaveTypeOrder(typeKey: string | null | undefined): number {
  const index = LEAVE_TYPE_KEYS.indexOf(typeKey as LeaveTypeKey);
  return index === -1 ? LEAVE_TYPE_KEYS.length : index;
}

/** Sort comparator: Annual, Sick, Emergency, then anything else by name. */
export function compareLeaveTypes(
  a: { typeKey: string | null; name: string },
  b: { typeKey: string | null; name: string },
): number {
  return leaveTypeOrder(a.typeKey) - leaveTypeOrder(b.typeKey) || a.name.localeCompare(b.name);
}

export type ApprovalPreviewLine = {
  year: number;
  /** Working days of the request that fall in `year`. */
  needed: number;
  /** Balance if this request were not holding any days (what is available to it). */
  before: number;
  /** Balance once it is approved. Rejecting the request leaves the balance at `before`. */
  after: number;
};

/**
 * Phase 27 (request 6) — what the admin sees next to a PENDING request:
 * "Annual: 21 → 18 after approving".
 *
 * A pending request already holds its days (remaining = allowance + adjustments
 * - approved - pending), so approving it does not change `remaining` — it is
 * `after`. What it would be without the request is `before = remaining +
 * needed`, and that is also what rejecting returns to the employee.
 *
 * Years with no known balance, and unlimited types (null), are left out.
 */
export function approvalPreview(
  needByYear: Map<number, number>,
  remainingByYear: Map<number, number | null>,
): ApprovalPreviewLine[] {
  const lines: ApprovalPreviewLine[] = [];
  for (const [year, needed] of [...needByYear.entries()].sort(([a], [b]) => a - b)) {
    if (needed === 0) continue;
    const remaining = remainingByYear.get(year);
    if (remaining === undefined || remaining === null) continue;
    lines.push({ year, needed, before: Math.round((remaining + needed) * 10) / 10, after: remaining });
  }
  return lines;
}

export type BalanceRow = {
  employeeId: string;
  employeeName: string;
  department: string;
  leaveTypeId: string;
  leaveTypeName: string;
  isUnlimited: boolean;
  allowance: number;
  override: boolean;
  adjustments: number;
  approved: number;
  pending: number;
  /** Phase 29: company-closure days charged to this balance (Annual only). */
  closureDays: number;
  remaining: number | null;
};

function csvEscape(value: string | number): string {
  const str = String(value);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

const STATUS_LABEL: Record<BalanceStatus, string> = {
  unlimited: "No limit",
  over: "Over limit",
  low: "Low",
  ok: "OK",
};

export function balanceStatusLabel(status: BalanceStatus): string {
  return STATUS_LABEL[status];
}

/** The leave-balances CSV: the same figures the admin table and /me/leave show. */
export function leaveBalancesCsv(year: number, rows: readonly BalanceRow[]): string {
  const header = [
    "Year",
    "Employee",
    "Department",
    "Leave type",
    "Allowance",
    "Override",
    "Adjustments",
    "Used",
    "Pending",
    "Company closure",
    "Remaining",
    "Status",
  ];
  const lines = rows.map((r) => [
    year,
    r.employeeName,
    r.department,
    r.leaveTypeName,
    r.isUnlimited ? "No limit" : formatDays(r.allowance),
    r.override ? "Yes" : "No",
    formatDays(r.adjustments),
    formatDays(r.approved),
    formatDays(r.pending),
    formatDays(r.closureDays),
    r.remaining === null ? "No limit" : formatDays(r.remaining),
    STATUS_LABEL[balanceStatus(r.remaining)],
  ]);
  return [header, ...lines].map((line) => line.map(csvEscape).join(",")).join("\n");
}

/**
 * Phase 29 (FR-CLS-07) — an employee whose ANNUAL balance went below zero
 * because of a company closure, and so needs an administrator's adjustment
 * (the Phase 25 guard blocks their further Annual requests until then).
 */
export type ClosureShortfall = { employeeId: string; employeeName: string; department: string; shortBy: number; closureDays: number };

export function closureShortfalls(rows: readonly BalanceRow[]): ClosureShortfall[] {
  return rows
    .filter((r) => r.closureDays > 0 && r.remaining !== null && r.remaining < 0)
    .map((r) => ({
      employeeId: r.employeeId,
      employeeName: r.employeeName,
      department: r.department,
      shortBy: Math.round(-(r.remaining as number) * 10) / 10,
      closureDays: r.closureDays,
    }))
    .sort((a, b) => b.shortBy - a.shortBy || a.employeeName.localeCompare(b.employeeName));
}
