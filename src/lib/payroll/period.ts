/**
 * Phase 19 — the single definition of "which pay month" in the app.
 *
 * Pay months are Africa/Nairobi calendar months (UTC+3, no DST). Before this
 * file the payroll page, the employee payslip page and payslip.tsx each had
 * their own month-bound maths, two of them reading the server's local clock,
 * so around midnight on the 1st the three could disagree. Everything now goes
 * through here. The SQL mirror is public.nairobi_today() / pay_period_of() /
 * pay_period_close_allowed_at() in 0021_pay_periods.sql.
 */

export const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Today's date in Nairobi as YYYY-MM-DD. */
export function nairobiToday(now: Date = new Date()): string {
  return new Date(now.getTime() + NAIROBI_OFFSET_MS).toISOString().slice(0, 10);
}

/** The Nairobi pay month ("YYYY-MM") containing `now`. */
export function currentPeriod(now: Date = new Date()): string {
  return nairobiToday(now).slice(0, 7);
}

export function isValidPeriod(value: string | null | undefined): value is string {
  return !!value && PERIOD_PATTERN.test(value);
}

/** First and last day of a pay month, as YYYY-MM-DD. */
export function periodBounds(period: string): { start: string; end: string } {
  const [year, month] = period.split("-").map(Number);
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/** Resolve a `?month=` search param (falling back to the current Nairobi month). */
export function resolvePeriod(param?: string | null, now: Date = new Date()) {
  const period = isValidPeriod(param) ? param : currentPeriod(now);
  return { period, ...periodBounds(period) };
}

/** The pay month containing a YYYY-MM-DD work date. */
export function periodOfDate(date: string): string {
  return date.slice(0, 7);
}

/** Earliest instant a period can be closed: 04:00 Nairobi the day after it ends. */
export function periodCloseAllowedAt(period: string): Date {
  const { end } = periodBounds(period);
  const [y, m, d] = end.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1, 4) - NAIROBI_OFFSET_MS);
}

export function canClosePeriod(period: string, now: Date = new Date()): boolean {
  return now.getTime() >= periodCloseAllowedAt(period).getTime();
}
