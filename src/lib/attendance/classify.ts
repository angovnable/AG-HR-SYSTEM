export type AttendanceStatus = "on_time" | "late" | "absent";

/**
 * Mirrors the classification branch inside record_clock_event() in
 * 0003_attendance.sql — that SQL version is authoritative for what gets
 * stored (never trust the client for a figure that feeds Phase 3's
 * deduction engine); this one exists so the same rule can be unit-tested
 * here and reused for client-side preview/display (e.g. a payslip
 * breakdown in Phase 3 showing "14 minutes late"). Keep the two in sync
 * by hand if the grace-period rule ever changes.
 *
 * @param startTime "HH:MM" (24-hour), the work location's official start time
 * @param gracePeriodMinutes minutes after startTime before lateness counts
 * @param clockInTime "HH:MM" (24-hour) or a Date, the local time of the clock-in
 */
export function classifyClockIn(params: {
  startTime: string;
  gracePeriodMinutes: number;
  clockInTime: string | Date;
}): { status: Extract<AttendanceStatus, "on_time" | "late">; minutesLate: number } {
  const startMinutes = toMinutes(params.startTime);
  const clockInMinutes =
    typeof params.clockInTime === "string"
      ? toMinutes(params.clockInTime)
      : params.clockInTime.getHours() * 60 + params.clockInTime.getMinutes();

  const minutesAfterStart = clockInMinutes - startMinutes;

  if (minutesAfterStart <= params.gracePeriodMinutes) {
    return { status: "on_time", minutesLate: 0 };
  }

  return {
    status: "late",
    minutesLate: minutesAfterStart - params.gracePeriodMinutes,
  };
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}
