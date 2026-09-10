/**
 * Mirrors leave_requests_compute_days() in 0005_leave.sql — that SQL
 * trigger is what actually gets stored (days_requested); this exists for
 * client-side preview ("this request covers N working days") before
 * submitting, and for unit tests. Not a security-sensitive figure in
 * either form — see the migration's header comment for why (the actual
 * payroll exemption in run_day_close() checks approval status + date
 * range directly, never this count).
 *
 * @param workingDaysOfWeek 0=Sunday..6=Saturday, matching Postgres's extract(dow) convention
 */
export function countWorkingDaysInRange(
  startDate: string,
  endDate: string,
  workingDaysOfWeek: number[],
): number {
  const start = new Date(startDate + "T00:00:00Z");
  const end = new Date(endDate + "T00:00:00Z");
  if (end < start) return 0;

  let count = 0;
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (workingDaysOfWeek.includes(d.getUTCDay())) {
      count += 1;
    }
  }
  return count;
}
