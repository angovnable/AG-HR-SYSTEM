/**
 * Phase 31 (FR-NSH) — pure helpers for night shifts, mirroring the rules in
 * supabase/migrations/0032_night_shifts.sql. The database is the authority
 * (apply_/approve_night_shift() re-check every rule); this exists so forms can
 * block obvious mistakes early and so the wording is identical everywhere.
 * Change both together.
 */

/** Sanity ceiling for the flat amount (the database enforces the same). */
export const NIGHT_SHIFT_AMOUNT_MAX_KES = 100_000;
/** The night window cannot start before midday (the database enforces the same). */
export const NIGHT_WINDOW_EARLIEST = "12:00";
/** How far ahead an application may be made. */
export const NIGHT_SHIFT_MAX_DAYS_AHEAD = 60;
/** How far back an ADMIN may record a shift on an employee's behalf. */
export const NIGHT_SHIFT_MAX_DAYS_BACK_ADMIN = 31;

export type NightShiftStatus = "pending" | "approved" | "rejected" | "cancelled";

export const NIGHT_SHIFT_STATUS_LABEL: Record<NightShiftStatus, string> = {
  pending: "Awaiting decision",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Withdrawn",
};

/** Adds whole days to a YYYY-MM-DD date. Pure string/UTC maths — no timezone involved. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** "Fri 10 Oct" for a YYYY-MM-DD date. */
export function formatShiftDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

/** "Fri 10 Oct → Sat 11 Oct" — the night spans two calendar dates. */
export function formatShiftSpan(date: string): string {
  return `${formatShiftDate(date)} → ${formatShiftDate(addDays(date, 1))}`;
}

/**
 * The first date an admin may approve a shift: the shift date has to have
 * passed (approve_night_shift() compares against today in Africa/Nairobi).
 */
export function approvableFrom(shiftDate: string): string {
  return addDays(shiftDate, 1);
}

export function canApprove(shiftDate: string, today: string): boolean {
  return shiftDate < today;
}

/** An employee may withdraw a pending application until the shift date begins. */
export function canWithdraw(shiftDate: string, today: string): boolean {
  return shiftDate >= today;
}

/**
 * Validates the date of a new application. `forSelf` = the employee applying
 * (today or later); an admin recording for someone may go back 31 days.
 * Returns an error message, or null when valid.
 */
export function validateShiftDate(date: string, today: string, forSelf: boolean): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Choose the date the night shift starts.";
  if (forSelf && date < today) {
    return "A night shift must be applied for on or before the day it starts. Ask an administrator to record it.";
  }
  if (!forSelf && date < addDays(today, -NIGHT_SHIFT_MAX_DAYS_BACK_ADMIN)) {
    return `A night shift can only be recorded for the last ${NIGHT_SHIFT_MAX_DAYS_BACK_ADMIN} days or the next ${NIGHT_SHIFT_MAX_DAYS_AHEAD}.`;
  }
  if (date > addDays(today, NIGHT_SHIFT_MAX_DAYS_AHEAD)) {
    return `A night shift can only be applied for up to ${NIGHT_SHIFT_MAX_DAYS_AHEAD} days ahead.`;
  }
  return null;
}

/** The admin-entered flat amount and night window. Returns an error message, or null when valid. */
export function validateNightShiftSettings(input: { amount: number; windowStart: string }): string | null {
  const { amount, windowStart } = input;
  if (!Number.isFinite(amount) || amount < 0 || amount > NIGHT_SHIFT_AMOUNT_MAX_KES) {
    return `The night-shift amount must be between KES 0 and KES ${NIGHT_SHIFT_AMOUNT_MAX_KES.toLocaleString("en-US")} (0 switches night shifts off).`;
  }
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) {
    return "The amount can have at most 2 decimal places.";
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(windowStart)) {
    return "Enter the night window start as a time, for example 18:00.";
  }
  if (windowStart < NIGHT_WINDOW_EARLIEST) {
    return "The night window must start at 12:00 or later.";
  }
  return null;
}

/** "Night shift × 3" — the one grouped payslip line's label. */
export function nightShiftLabel(count: number): string {
  return `Night shift × ${count}`;
}
