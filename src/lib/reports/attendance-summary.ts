/**
 * Pure aggregation helpers for FR-REP-02's attendance trend views, kept
 * out of the page component so the group-by/rate logic is unit-testable
 * without a Supabase client — same reasoning as lib/messaging/format.ts.
 */

export type AttendanceStatus = "on_time" | "late" | "absent" | "on_leave";

export type AttendanceStatusCounts = {
  onTime: number;
  late: number;
  absent: number;
  onLeave: number;
};

function emptyCounts(): AttendanceStatusCounts {
  return { onTime: 0, late: 0, absent: 0, onLeave: 0 };
}

function addStatus(counts: AttendanceStatusCounts, status: AttendanceStatus): void {
  if (status === "on_time") counts.onTime += 1;
  else if (status === "late") counts.late += 1;
  else if (status === "absent") counts.absent += 1;
  else counts.onLeave += 1;
}

/**
 * Groups attendance_days rows by an arbitrary key (department for the
 * department trend, employee id for the individual trend) and tallies
 * on_time/late/absent/on_leave counts per group.
 */
export function groupAttendanceCounts<T>(
  rows: T[],
  statusOf: (row: T) => AttendanceStatus,
  keyOf: (row: T) => string,
): Map<string, AttendanceStatusCounts> {
  const groups = new Map<string, AttendanceStatusCounts>();
  for (const row of rows) {
    const key = keyOf(row);
    const counts = groups.get(key) ?? emptyCounts();
    addStatus(counts, statusOf(row));
    groups.set(key, counts);
  }
  return groups;
}

/**
 * Attendance rate as a percentage. on_leave days are excluded from the
 * denominator — an approved absence is excused, not a failure to attend,
 * so counting it against the rate would penalize employees for taking
 * leave they were entitled to. This is a reporting convention, not
 * something the SRS specifies a formula for — flag for the Client if a
 * different definition (e.g. treating on_leave as fully present) is
 * expected instead.
 */
export function attendanceRate(counts: AttendanceStatusCounts): number {
  const total = counts.onTime + counts.late + counts.absent;
  if (total === 0) return 0;
  return Math.round(((counts.onTime + counts.late) / total) * 1000) / 10;
}
