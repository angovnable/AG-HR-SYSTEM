/**
 * Mirrors the deduction math inside run_day_close() in
 * 0004_payroll.sql — that SQL version is authoritative for what gets
 * stored and billed (FR-PAY-07: never client-alterable); these exist for
 * unit testing against FR-PAY-02's worked examples and for any
 * client-side preview (e.g. "here's what today would cost you so far").
 * Keep both in sync by hand if the formulas ever change.
 */

/**
 * FR-PAY-02: KES `ratePerHour` per FULL hour late, counted from the
 * official start time — NOT from the end of the grace period. The grace
 * period only gates whether the day counts as "late" at all (see
 * classify.ts); once it does, the hour-count uses the raw elapsed
 * minutes since start.
 *
 * Worked examples from the SRS, all of which this function is tested
 * against exactly:
 *   - 5 min after start (within a 10-min grace) → not late at all → N/A here
 *   - 65 min after start → floor(65/60) = 1 full hour → KES 50
 *   - 130 min after start → floor(130/60) = 2 full hours → KES 100
 *
 * @param rawMinutesSinceStart minutes from official start to actual clock-in, NOT grace-adjusted
 */
export function calculateLateDeduction(
  rawMinutesSinceStart: number,
  ratePerHour: number,
): { hoursLate: number; amount: number } {
  const hoursLate = Math.floor(Math.max(0, rawMinutesSinceStart) / 60);
  return { hoursLate, amount: hoursLate * ratePerHour };
}

/**
 * FR-PAY-04: a full-day absence costs a proportion of the employee's
 * daily salary (base monthly salary ÷ configured working days/month),
 * independent of the lateness formula above.
 */
export function calculateAbsenceDeduction(
  baseSalary: number,
  workingDaysPerMonth: number,
): number {
  if (workingDaysPerMonth <= 0) return 0;
  return Math.round((baseSalary / workingDaysPerMonth) * 100) / 100;
}
