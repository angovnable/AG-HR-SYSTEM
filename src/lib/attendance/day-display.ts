/**
 * Phase 28B — how one attendance_days row is shown and counted.
 *
 * The decision "this day is non-deductible" is made once, in the database
 * (public.non_deductible_day_reason(), written to attendance_days
 * .non_deductible_reason by record_clock_event()). Nothing here re-derives it
 * from the holiday table: the UI only reads the stored reason.
 */
export type NonDeductibleReason = "public_holiday" | "closure_day" | "post_night_shift" | "night_shift_pending";

const REASON_LABEL: Record<string, string> = {
  public_holiday: "Public holiday",
  closure_day: "Company closure",
  post_night_shift: "Rest day after night shift",
  // Held, not yet final: the admin has not decided the night shift (Phase 31).
  night_shift_pending: "Awaiting night-shift decision",
};

export function nonDeductibleLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return REASON_LABEL[reason] ?? "Non-working day";
}

type DayRow = {
  status: string;
  minutes_late?: number | null;
  non_deductible_reason?: string | null;
};

/** True when the row must be ignored by lateness and attendance-rate summaries. */
export function isNonDeductibleDay(row: { non_deductible_reason?: string | null }): boolean {
  return !!row.non_deductible_reason;
}

/** Rows that count toward lateness / attendance-rate summaries. */
export function countableDays<T extends { non_deductible_reason?: string | null }>(rows: T[]): T[] {
  return rows.filter((r) => !isNonDeductibleDay(r));
}

/**
 * The one-line detail under a day's date: "— 12 min late" only for a genuinely
 * late ordinary day; a non-deductible day shows its reason instead, never a
 * late warning.
 */
export function lateDetail(row: DayRow): string | null {
  if (isNonDeductibleDay(row)) return nonDeductibleLabel(row.non_deductible_reason);
  if (row.status === "late" && row.minutes_late != null) return `${row.minutes_late} min late`;
  return null;
}
