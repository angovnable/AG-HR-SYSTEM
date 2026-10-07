import { suggestedKenyanHolidays } from "./kenya-holidays";

/**
 * Phase 29 (FR-CLS-02/03/04) — the closure preview shown BEFORE saving.
 *
 * This is the TypeScript mirror of public.closure_charge_dates() (0030): the
 * dates charged to annual leave are the closure's working days of the
 * organisation's work week, minus declared public holidays. (Per-employee
 * start dates and exemptions are applied by the database; the preview is the
 * organisation-wide figure for a full-year, non-exempt employee.) The database
 * is the authority; this exists so a missing holiday is visible before saving.
 *
 * Worked example (tests): 23 Dec 2025 to 1 Jan 2026, Mon-Sat work week, holidays
 * on 25 Dec, 26 Dec and 1 Jan -> 23, 24, 27, 29, 30, 31 Dec = 6 days.
 */
export type ClosureHoliday = { date: string; name: string };

export type ExcludedDate = {
  date: string;
  reason: "public_holiday" | "non_working_day";
  /** The holiday's name, or the weekday for a non-working day. */
  label: string;
};

export type ClosurePreview = {
  /** False when the dates cannot be previewed (see `error`). */
  valid: boolean;
  error: string | null;
  chargedDates: string[];
  chargedDays: number;
  /** Charged days per calendar year (a closure spanning year-end is split). */
  byYear: { year: number; days: number }[];
  excluded: ExcludedDate[];
  warnings: string[];
};

/** Longest closure the database accepts (end - start <= 120 days). */
export const MAX_CLOSURE_SPAN_DAYS = 120;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "2025-12-25" -> "25 Dec" */
export function shortDate(date: string): string {
  return `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
}

function parse(date: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const d = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function empty(error: string | null): ClosurePreview {
  return { valid: false, error, chargedDates: [], chargedDays: 0, byYear: [], excluded: [], warnings: [] };
}

export function previewClosure(input: {
  start: string;
  end: string;
  workingDaysOfWeek: number[];
  holidays: readonly ClosureHoliday[];
}): ClosurePreview {
  const { start, end, workingDaysOfWeek, holidays } = input;
  if (!start || !end) return empty(null);
  const from = parse(start);
  const to = parse(end);
  if (!from || !to) return empty("Enter valid dates.");
  if (to < from) return empty("The end date can't be before the start date.");
  const span = Math.round((to.getTime() - from.getTime()) / 86_400_000);
  if (span > MAX_CLOSURE_SPAN_DAYS) return empty(`A closure can last at most ${MAX_CLOSURE_SPAN_DAYS + 1} days. Check the dates.`);

  const holidayByDate = new Map(holidays.map((h) => [h.date, h.name]));
  const chargedDates: string[] = [];
  const excluded: ExcludedDate[] = [];

  for (let d = new Date(from); d <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    const date = d.toISOString().slice(0, 10);
    const holiday = holidayByDate.get(date);
    if (holiday !== undefined) {
      excluded.push({ date, reason: "public_holiday", label: holiday });
    } else if (!workingDaysOfWeek.includes(d.getUTCDay())) {
      excluded.push({ date, reason: "non_working_day", label: WEEKDAYS[d.getUTCDay()] });
    } else {
      chargedDates.push(date);
    }
  }

  const perYear = new Map<number, number>();
  for (const date of chargedDates) {
    const year = Number(date.slice(0, 4));
    perYear.set(year, (perYear.get(year) ?? 0) + 1);
  }

  // A holiday the admin has not recorded would be charged as an ordinary leave
  // day. Warn for every well-known Kenyan holiday that falls on a charged date.
  const warnings: string[] = [];
  const charged = new Set(chargedDates);
  for (let year = from.getUTCFullYear(); year <= to.getUTCFullYear(); year += 1) {
    for (const h of suggestedKenyanHolidays(year)) {
      if (charged.has(h.date)) {
        warnings.push(
          `${shortDate(h.date)} (${h.name}) is inside this closure but is not in your public holidays, so it will be charged as a leave day. ` +
            `Add it under Settings → Public holidays first if it should not be charged.`,
        );
      }
    }
  }

  return {
    valid: true,
    error: null,
    chargedDates,
    chargedDays: chargedDates.length,
    byYear: [...perYear.entries()].sort(([a], [b]) => a - b).map(([year, days]) => ({ year, days })),
    excluded,
    warnings,
  };
}

/** "25 Dec, 26 Dec, 1 Jan, and Sunday" — what was left out, in one line (empty when nothing was). */
export function describeExclusions(preview: ClosurePreview): string {
  const holidays = preview.excluded.filter((e) => e.reason === "public_holiday").map((e) => shortDate(e.date));
  const weekdays: string[] = [];
  for (const e of preview.excluded) {
    if (e.reason === "non_working_day" && !weekdays.includes(e.label)) weekdays.push(e.label);
  }
  const parts = [...holidays, ...weekdays];
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
}

/** "6 working days charged" / "1 working day charged" / "No working days charged". */
export function chargedSummary(preview: ClosurePreview): string {
  if (preview.chargedDays === 0) return "No working days charged";
  return `${preview.chargedDays} working day${preview.chargedDays === 1 ? "" : "s"} charged`;
}
