import { BONUS_CATEGORY_LABEL, netPay, toCents, type BonusCategory } from "./bonuses";
import { formatMinutes } from "../overtime/calc";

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
 *  - Overtime (Phase 30) is one grouped earnings line: "Overtime × 2 (3 hrs 30
 *    min)", with the dates underneath. Reversed overtime never reaches it.
 *  - Night shifts (Phase 31) are one grouped earnings line: "Night shift × 3",
 *    with the dates underneath. Reversed night shifts never reach it.
 *  - Totals sum in integer cents, and net = base + bonuses + overtime + night
 *    shifts − deductions via netPay(), the same function the payroll page and
 *    CSV use.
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
  /** Phase 28: raw minutes late from the official start (new lateness rule). NULL on older rows. */
  late_minutes?: number | null;
  /** Phase 28: an absent row created because lateness exceeded half the daily wage. */
  converted_from_lateness?: boolean | null;
};

export type RawBonus = {
  category: string;
  reason: string;
  amount: number;
};

/** One approved, non-reversed overtime record (live row or snapshot line). */
export type RawOvertime = {
  work_date: string; // YYYY-MM-DD
  /** Paid minutes (already capped at the daily maximum). */
  minutes: number;
  amount: number;
};

/** One approved, non-reversed night shift (live row or snapshot line). */
export type RawNightShift = {
  work_date: string; // YYYY-MM-DD — the date the shift STARTS
  amount: number;
};

export type DeductionKind = "late" | "absent" | "converted" | "manual" | "other";

export type DeductionGroup = {
  kind: DeductionKind;
  /** Short human description, e.g. "Late arrivals × 3 (5 hrs total)". */
  label: string;
  /** Small-print dates, e.g. "3 Sep, 9 Sep, 17 Sep" — null when the label already carries them. */
  dateText: string | null;
  /** The raw work dates behind this line, oldest first. */
  dates: string[];
  count: number;
  /** Whole hours late across the group (legacy hourly rule); null when not a late line or unknown. */
  hours: number | null;
  /** Total minutes late across the group (Phase 28 rule); null when not a late line or any row lacks it. */
  minutes: number | null;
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

export type OvertimeGroup = {
  /** "Overtime × 2 (3 hrs 30 min)" */
  label: string;
  /** "10 Mar, 13 Mar" — capped like the deduction dates. */
  dateText: string;
  dates: string[];
  count: number;
  minutes: number;
  amount: number;
};

export type NightShiftGroup = {
  /** "Night shift × 3" */
  label: string;
  /** "3 Oct, 10 Oct, 17 Oct" — capped like the deduction dates. */
  dateText: string;
  dates: string[];
  count: number;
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
  /** Phase 30: the single grouped overtime line, or null when there is none. */
  overtime: OvertimeGroup | null;
  totalOvertime: number;
  /** Phase 31: the single grouped night-shift line, or null when there is none. */
  nightShift: NightShiftGroup | null;
  totalNightShift: number;
  /** Base salary + bonuses + overtime + night shifts. */
  earnings: number;
  deductions: DeductionGroup[];
  /** Number of individual (ungrouped) deduction rows behind `deductions`. */
  deductionCount: number;
  totalDeductions: number;
  netPay: number;
  /** Reversed deductions, bonuses, overtime and night shifts, for the single footnote. */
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
    // Phase 28 rows carry raw minutes instead of hours; show them when every row has them.
    const minutes = late.every((r) => r.late_minutes != null) ? late.reduce((sum, r) => sum + (r.late_minutes ?? 0), 0) : null;
    const minutesText = hours == null && minutes != null ? ` (${minutes} ${minutes === 1 ? "min" : "mins"} total)` : "";
    groups.push({
      kind: "late",
      label: `Late arrivals × ${late.length}${hoursText}${minutesText}`,
      dateText: listDates(late.map((r) => r.work_date)),
      dates: late.map((r) => r.work_date),
      count: late.length,
      hours,
      minutes,
      amount: sumCents(late.map((r) => r.amount)),
      fullReason: null,
    });
  }

  const absentAll = sorted.filter((r) => r.deduction_type === "absent");
  const converted = absentAll.filter((r) => r.converted_from_lateness === true);
  const absent = absentAll.filter((r) => r.converted_from_lateness !== true);
  if (absent.length > 0) {
    const inLabel = absent.length <= 3;
    groups.push({
      kind: "absent",
      label: `Absent × ${absent.length}${inLabel ? ` (${absent.map((r) => formatShortDate(r.work_date)).join(", ")})` : ""}`,
      dateText: inLabel ? null : listDates(absent.map((r) => r.work_date)),
      dates: absent.map((r) => r.work_date),
      count: absent.length,
      hours: null,
      minutes: null,
      amount: sumCents(absent.map((r) => r.amount)),
      fullReason: null,
    });
  }

  // Phase 28: days where lateness passed half the daily wage and was charged as a full absent day.
  if (converted.length > 0) {
    const inLabel = converted.length <= 3;
    const minutes = converted.every((r) => r.late_minutes != null) ? converted.reduce((sum, r) => sum + (r.late_minutes ?? 0), 0) : null;
    groups.push({
      kind: "converted",
      label: `Absent day, converted from lateness × ${converted.length}${inLabel ? ` (${converted.map((r) => formatShortDate(r.work_date)).join(", ")})` : ""}`,
      dateText: inLabel ? null : listDates(converted.map((r) => r.work_date)),
      dates: converted.map((r) => r.work_date),
      count: converted.length,
      hours: null,
      minutes,
      amount: sumCents(converted.map((r) => r.amount)),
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
      minutes: null,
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
      minutes: null,
      amount: sumCents(rowsOfType.map((r) => r.amount)),
      fullReason: null,
    });
  }

  return groups;
}

/** Groups a month's approved overtime into the one payslip line. Null when there is none. */
export function groupOvertime(rows: RawOvertime[]): OvertimeGroup | null {
  if (rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => a.work_date.localeCompare(b.work_date));
  const minutes = sorted.reduce((sum, r) => sum + r.minutes, 0);
  return {
    label: `Overtime × ${sorted.length} (${formatMinutes(minutes)})`,
    dateText: listDates(sorted.map((r) => r.work_date)),
    dates: sorted.map((r) => r.work_date),
    count: sorted.length,
    minutes,
    amount: sumCents(sorted.map((r) => r.amount)),
  };
}

/** Groups a month's approved night shifts into the one payslip line. Null when there is none. */
export function groupNightShifts(rows: RawNightShift[]): NightShiftGroup | null {
  if (rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => a.work_date.localeCompare(b.work_date));
  return {
    label: `Night shift × ${sorted.length}`,
    dateText: listDates(sorted.map((r) => r.work_date)),
    dates: sorted.map((r) => r.work_date),
    count: sorted.length,
    amount: sumCents(sorted.map((r) => r.amount)),
  };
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
  /** Phase 30: approved, non-reversed overtime only. Omit for none. */
  overtime?: RawOvertime[];
  /** Phase 31: approved, non-reversed night shifts only. Omit for none. */
  nightShifts?: RawNightShift[];
  reversedCount: number;
  /** True while the month has no closed snapshot for this employee. */
  provisional: boolean;
  /**
   * For a closed month, the totals stored in the snapshot. They are the
   * authoritative frozen figures; when present they win over a re-sum.
   */
  frozenTotals?: { bonuses: number; deductions: number; overtime?: number; nightShift?: number };
};

export function buildPayslipModel(input: BuildPayslipInput): PayslipModel {
  const bonuses = input.bonuses.map(toBonusLine);
  const overtimeRows = input.overtime ?? [];
  const totalOvertime = input.frozenTotals?.overtime ?? sumCents(overtimeRows.map((o) => o.amount));
  const nightRows = input.nightShifts ?? [];
  const totalNightShift = input.frozenTotals?.nightShift ?? sumCents(nightRows.map((n) => n.amount));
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
    overtime: groupOvertime(overtimeRows),
    totalOvertime,
    nightShift: groupNightShifts(nightRows),
    totalNightShift,
    earnings: (toCents(baseSalary) + toCents(totalBonuses) + toCents(totalOvertime) + toCents(totalNightShift)) / 100,
    deductions: groupDeductions(input.deductions),
    deductionCount: input.deductions.length,
    totalDeductions,
    netPay: netPay(baseSalary, totalBonuses, totalDeductions, totalOvertime, totalNightShift),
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
      if (group.hours != null) {
        // Rows written before Phase 28 used the old hourly rule.
        return "Recorded when you clocked in more than the grace period after your work location's start time. Late time was charged per full hour at your organisation's rate; arrivals under one hour are listed at KES 0.00.";
      }
      return "Recorded when you clocked in more than the grace period after your work location's start time. Minutes are counted from the official start time: a flat first-block amount covers the first block, then each further minute is charged at the per-minute rate your organisation has set.";
    case "converted":
      return "You clocked in late, but the lateness charge would have been more than half of a day's pay, so the day was counted as a full absent day instead. You are not charged the lateness amount on top of it. Your attendance record still shows that you came in.";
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
