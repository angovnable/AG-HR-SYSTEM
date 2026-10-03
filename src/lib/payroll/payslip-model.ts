import { BONUS_CATEGORY_LABEL, netPay, toCents, type BonusCategory } from "./bonuses";

/**
 * Phase 23 (FR-SLP-01 .. FR-SLP-08) — the ONE place a payslip's figures and
 * wording are decided. The PDF template and the on-screen /me/payslip page
 * both render a PayslipModel built here, so they cannot disagree about what a
 * month contains. Pure and unit-tested: no database, no React.
 *
 * Rules baked in here:
 *  - Reversed rows never reach the tables; they only raise `reversedCount`
 *    (the single "Reversed adjustments" footnote — confirmed decision).
 *  - Repeated automatic deductions are grouped so the page stays short:
 *    "Late arrivals × 3 (5 hrs total)", "Absent × 1 (12 Sep)".
 *  - Manual deductions stay one line each, with the admin's reason cut to
 *    about 40 characters.
 *  - Totals sum in integer cents, and net = base + bonuses − deductions via
 *    netPay(), the same function the payroll page and CSV use.
 */

export const REASON_PREVIEW_CHARS = 40;
/** Dates printed under a grouped line before collapsing to "+N more". */
export const MAX_LISTED_DATES = 8;

export type RawDeduction = {
  work_date: string; // YYYY-MM-DD
  deduction_type: string;
  amount: number;
  hours_late: number | null;
  adjustment_reason: string | null;
};

export type RawBonus = {
  category: string;
  reason: string;
  amount: number;
};

export type DeductionKind = "late" | "absent" | "manual" | "other";

export type DeductionGroup = {
  kind: DeductionKind;
  /** Short human description, e.g. "Late arrivals × 3 (5 hrs total)". */
  label: string;
  /** Small-print dates, e.g. "3 Sep, 9 Sep, 17 Sep" — null when the label already carries them. */
  dateText: string | null;
  /** The raw work dates behind this line, oldest first. */
  dates: string[];
  count: number;
  /** Whole hours late across the group; null when not a late line or unknown. */
  hours: number | null;
  amount: number;
  /** Full, untruncated admin reason for a manual line (on-screen detail). */
  fullReason: string | null;
};

export type BonusLine = {
  category: string;
  categoryLabel: string;
  /** "Performance — Q3 targets" with the reason cut to ~40 chars. */
  label: string;
  fullReason: string;
  amount: number;
};

export type PayslipModel = {
  period: string; // YYYY-MM
  periodLabel: string; // "September 2026"
  /** False when the employee has no base salary — no payslip can be produced. */
  hasSalary: boolean;
  /** True while the month is not closed for this employee (figures can still change). */
  provisional: boolean;
  baseSalary: number;
  bonuses: BonusLine[];
  totalBonuses: number;
  /** Base salary + bonuses. */
  earnings: number;
  deductions: DeductionGroup[];
  /** Number of individual (ungrouped) deduction rows behind `deductions`. */
  deductionCount: number;
  totalDeductions: number;
  netPay: number;
  /** Reversed deductions + reversed bonuses, for the single footnote. */
  reversedCount: number;
};

export type PayslipEmployee = {
  fullName: string;
  departmentName: string | null;
  jobTitle: string | null;
  employmentType: string | null;
};

// ---------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "September 2026" for "2026-09". Pure string maths — no timezone involved. */
export function formatPeriodLabel(period: string): string {
  const [year, month] = period.split("-").map(Number);
  return `${MONTH_LONG[month - 1] ?? "Unknown"} ${year}`;
}

/** "12 Sep" for "2026-09-12". */
export function formatShortDate(date: string): string {
  const [, month, day] = date.split("-").map(Number);
  return `${day} ${MONTH_SHORT[month - 1] ?? "?"}`;
}

/** "KES 12,345.60" — always KES, always two decimals, always en-KE grouping. */
export function formatKes(amount: number): string {
  return `KES ${amount.toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Cut to `max` characters, ending in an ellipsis when something was removed. */
export function truncate(text: string, max: number = REASON_PREVIEW_CHARS): string {
  const clean = text.trim().replace(/\s+/g, " ");
  return clean.length > max ? `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…` : clean;
}

function capitalise(text: string): string {
  return text.length === 0 ? text : text[0].toUpperCase() + text.slice(1);
}

function sumCents(values: number[]): number {
  return values.reduce((cents, v) => cents + toCents(v), 0) / 100;
}

function listDates(dates: string[]): string {
  const shown = dates.slice(0, MAX_LISTED_DATES).map(formatShortDate).join(", ");
  const extra = dates.length - MAX_LISTED_DATES;
  return extra > 0 ? `${shown} +${extra} more` : shown;
}

// ---------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------

function byDate(a: RawDeduction, b: RawDeduction): number {
  return a.work_date.localeCompare(b.work_date);
}

/**
 * Turns the (non-reversed) deduction rows of a month into the few lines the
 * payslip prints. Order: late arrivals, absences, manual items (by date), then
 * any other automatic type.
 */
export function groupDeductions(rows: RawDeduction[]): DeductionGroup[] {
  const sorted = [...rows].sort(byDate);
  const groups: DeductionGroup[] = [];

  const late = sorted.filter((r) => r.deduction_type === "late");
  if (late.length > 0) {
    const known = late.filter((r) => r.hours_late != null);
    // Hours are only reported when every late row carries them (older
    // snapshots may not) — a partial total would understate the lateness.
    const hours = known.length === late.length ? known.reduce((sum, r) => sum + (r.hours_late ?? 0), 0) : null;
    const hoursText = hours != null && hours > 0 ? ` (${hours} ${hours === 1 ? "hr" : "hrs"} total)` : "";
    groups.push({
      kind: "late",
      label: `Late arrivals × ${late.length}${hoursText}`,
      dateText: listDates(late.map((r) => r.work_date)),
      dates: late.map((r) => r.work_date),
      count: late.length,
      hours,
      amount: sumCents(late.map((r) => r.amount)),
      fullReason: null,
    });
  }

  const absent = sorted.filter((r) => r.deduction_type === "absent");
  if (absent.length > 0) {
    const inLabel = absent.length <= 3;
    groups.push({
      kind: "absent",
      label: `Absent × ${absent.length}${inLabel ? ` (${absent.map((r) => formatShortDate(r.work_date)).join(", ")})` : ""}`,
      dateText: inLabel ? null : listDates(absent.map((r) => r.work_date)),
      dates: absent.map((r) => r.work_date),
      count: absent.length,
      hours: null,
      amount: sumCents(absent.map((r) => r.amount)),
      fullReason: null,
    });
  }

  for (const r of sorted.filter((x) => x.deduction_type === "manual")) {
    const reason = r.adjustment_reason?.trim() ? r.adjustment_reason.trim() : null;
    groups.push({
      kind: "manual",
      label: reason ? `Manual: ${truncate(reason)}` : "Manual adjustment",
      dateText: formatShortDate(r.work_date),
      dates: [r.work_date],
      count: 1,
      hours: null,
      amount: toCents(r.amount) / 100,
      fullReason: reason,
    });
  }

  // Any future automatic type still shows up, one line per type, rather than vanishing.
  const known = new Set(["late", "absent", "manual"]);
  const otherTypes = [...new Set(sorted.filter((r) => !known.has(r.deduction_type)).map((r) => r.deduction_type))];
  for (const type of otherTypes) {
    const rowsOfType = sorted.filter((r) => r.deduction_type === type);
    groups.push({
      kind: "other",
      label: `${capitalise(type)} × ${rowsOfType.length}`,
      dateText: listDates(rowsOfType.map((r) => r.work_date)),
      dates: rowsOfType.map((r) => r.work_date),
      count: rowsOfType.length,
      hours: null,
      amount: sumCents(rowsOfType.map((r) => r.amount)),
      fullReason: null,
    });
  }

  return groups;
}

export function toBonusLine(b: RawBonus): BonusLine {
  const categoryLabel = BONUS_CATEGORY_LABEL[b.category as BonusCategory] ?? capitalise(b.category);
  const reason = b.reason.trim();
  return {
    category: b.category,
    categoryLabel,
    label: reason ? `${categoryLabel} — ${truncate(reason)}` : categoryLabel,
    fullReason: reason,
    amount: toCents(b.amount) / 100,
  };
}

// ---------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------

export type BuildPayslipInput = {
  period: string;
  baseSalary: number | null;
  /** Non-reversed rows only. */
  deductions: RawDeduction[];
  /** Non-reversed rows only. */
  bonuses: RawBonus[];
  reversedCount: number;
  /** True while the month has no closed snapshot for this employee. */
  provisional: boolean;
  /**
   * For a closed month, the totals stored in the snapshot. They are the
   * authoritative frozen figures; when present they win over a re-sum.
   */
  frozenTotals?: { bonuses: number; deductions: number };
};

export function buildPayslipModel(input: BuildPayslipInput): PayslipModel {
  const bonuses = input.bonuses.map(toBonusLine);
  const totalBonuses = input.frozenTotals?.bonuses ?? sumCents(input.bonuses.map((b) => b.amount));
  const totalDeductions = input.frozenTotals?.deductions ?? sumCents(input.deductions.map((d) => d.amount));
  const hasSalary = input.baseSalary != null;
  const baseSalary = input.baseSalary ?? 0;

  return {
    period: input.period,
    periodLabel: formatPeriodLabel(input.period),
    hasSalary,
    provisional: input.provisional,
    baseSalary,
    bonuses,
    totalBonuses,
    earnings: (toCents(baseSalary) + toCents(totalBonuses)) / 100,
    deductions: groupDeductions(input.deductions),
    deductionCount: input.deductions.length,
    totalDeductions,
    netPay: netPay(baseSalary, totalBonuses, totalDeductions),
    reversedCount: input.reversedCount,
  };
}

/** The wording of the single reversed-items footnote; null when nothing was reversed. */
export function reversedFootnote(count: number): string | null {
  if (count <= 0) return null;
  return `Reversed adjustments: ${count} ${count === 1 ? "item was" : "items were"} reversed and ${
    count === 1 ? "is" : "are"
  } not included above.`;
}

/**
 * The plain-English reason behind a deduction line, for the on-screen
 * expandable detail (SRS 4.1.2, Heuristic 10 — help and documentation).
 */
export function explainDeductionGroup(group: DeductionGroup): string {
  switch (group.kind) {
    case "late":
      return "Recorded when you clocked in more than the grace period after your work location's start time. Late time is charged per full hour at your organisation's rate; arrivals under one hour are listed at KES 0.00.";
    case "absent":
      return "Recorded when no clock-in was found for a working day and no approved leave covered it.";
    case "manual":
      return group.fullReason
        ? `Added manually by an administrator. Reason given: "${group.fullReason}"`
        : "Added manually by an administrator. No reason was recorded — ask your HR admin if you'd like more detail.";
    default:
      return "Ask your administrator if you're unsure why this was applied.";
  }
}
