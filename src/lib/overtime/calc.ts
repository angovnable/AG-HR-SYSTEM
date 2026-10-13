/**
 * Phase 30 (FR-OTM) — the TypeScript mirror of the overtime rules in
 * supabase/migrations/0031_overtime.sql. Pure and unit-tested. The database is
 * the authority (approve_overtime() recomputes everything); this exists so the
 * approval screen can show what an approval will pay before it is clicked, and
 * so the wording of durations is the same everywhere. Change both together.
 */

/** Sanity ceiling for the hourly rate (the database enforces the same). */
export const OVERTIME_RATE_MAX_KES = 100_000;
/** Daily maximum bounds (the database enforces the same). */
export const OVERTIME_MAX_HOURS_LIMIT = 12;

export type OvertimeStatus = "open" | "pending" | "approved" | "rejected" | "cancelled";

export const OVERTIME_STATUS_LABEL: Record<OvertimeStatus, string> = {
  open: "Still clocked in",
  pending: "Awaiting decision",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

/**
 * Pay for whole minutes at a flat hourly rate, rounded to the nearest shilling
 * (halves round up). Mirrors overtime_calc_amount(): minutes × rate ÷ 60.
 * Integer cents throughout so 0.1-style float drift cannot move a half-shilling.
 */
export function calculateOvertimePay(minutes: number, ratePerHour: number): number {
  if (!Number.isFinite(minutes) || !Number.isFinite(ratePerHour) || minutes <= 0 || ratePerHour <= 0) return 0;
  const rateCents = Math.round(ratePerHour * 100);
  // (minutes × rateCents ÷ 6000) is the amount in shillings; round half up in integers.
  const numerator = Math.floor(minutes) * rateCents;
  return Math.floor((numerator * 2 + 6000) / 12000);
}

/** Whole minutes between two instants (a part-minute is not paid). Never negative. */
export function wholeMinutesBetween(from: Date | string, to: Date | string): number {
  const ms = new Date(to).getTime() - new Date(from).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.floor(ms / 60_000);
}

export type OvertimeQuote = {
  workedMinutes: number;
  paidMinutes: number;
  capped: boolean;
  amount: number;
};

/** What approving a record would pay: minutes are capped at the daily maximum first. */
export function quoteOvertime(workedMinutes: number, ratePerHour: number, maxHoursPerDay: number): OvertimeQuote {
  const worked = Math.max(0, Math.floor(workedMinutes));
  const maxMinutes = Math.round(maxHoursPerDay * 60);
  const paidMinutes = Math.min(worked, maxMinutes);
  return { workedMinutes: worked, paidMinutes, capped: worked > maxMinutes, amount: calculateOvertimePay(paidMinutes, ratePerHour) };
}

/** '45 min', '1 hr', '1 hr 30 min', '2 hrs 5 min'. Mirrors overtime_duration_text(). */
export function formatMinutes(minutes: number): string {
  const m = Math.floor(minutes);
  if (!(m > 0)) return "0 min";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return `${h} ${h === 1 ? "hr" : "hrs"}${rest === 0 ? "" : ` ${rest} min`}`;
}

/** The admin-entered rate and daily maximum. Returns an error message, or null when valid. */
export function validateOvertimeSettings(input: { ratePerHour: number; maxHoursPerDay: number }): string | null {
  const { ratePerHour, maxHoursPerDay } = input;
  if (!Number.isFinite(ratePerHour) || ratePerHour < 0 || ratePerHour > OVERTIME_RATE_MAX_KES) {
    return `The hourly rate must be between KES 0 and KES ${OVERTIME_RATE_MAX_KES.toLocaleString("en-US")} (0 switches overtime off).`;
  }
  if (Math.abs(ratePerHour * 100 - Math.round(ratePerHour * 100)) > 1e-6) {
    return "The hourly rate can have at most 2 decimal places.";
  }
  if (!Number.isFinite(maxHoursPerDay) || maxHoursPerDay <= 0 || maxHoursPerDay > OVERTIME_MAX_HOURS_LIMIT) {
    return `The daily maximum must be more than 0 and at most ${OVERTIME_MAX_HOURS_LIMIT} hours.`;
  }
  if (Math.abs(maxHoursPerDay * 10 - Math.round(maxHoursPerDay * 10)) > 1e-6) {
    return "The daily maximum can have at most 1 decimal place (for example 6.5).";
  }
  return null;
}

/** Postgres `time` ('21:00:00') or an <input type=time> value ('21:00') → 'HH:MM', or null when empty/invalid. */
export function normalizeClockTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(value.trim());
  return match ? `${match[1]}:${match[2]}` : null;
}

/** "21:15" in Africa/Nairobi for an ISO timestamp. */
export function formatNairobiClock(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

/** "Tue 10 Mar" for a YYYY-MM-DD date (pure string maths — no timezone involved). */
export function formatOvertimeDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(dt);
}

/**
 * Converts a datetime-local value typed in Nairobi time ("2026-03-10T22:30")
 * to an ISO instant. Nairobi is UTC+3 all year, with no daylight saving.
 */
export function nairobiLocalToIso(value: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}:${match[3]}:00+03:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** The same instant as a datetime-local value in Nairobi time (the inverse of nairobiLocalToIso). */
export function isoToNairobiLocal(iso: string): string {
  const shifted = new Date(new Date(iso).getTime() + 3 * 3_600_000);
  return shifted.toISOString().slice(0, 16);
}
