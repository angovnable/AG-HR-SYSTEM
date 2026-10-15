import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { StatusBadge, type Status } from "@/components/ui/status-badge";
import { attendanceRate, groupAttendanceCounts } from "@/lib/reports/attendance-summary";
import { describeTimeFlag, formatClockTime, nairobiDateString } from "@/lib/attendance/time";
import { countableDays, isNonDeductibleDay, lateDetail, nonDeductibleLabel } from "@/lib/attendance/day-display";

function defaultRange(startParam?: string, endParam?: string) {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0));
  return {
    start: startParam ?? monthStart.toISOString().slice(0, 10),
    end: endParam ?? monthEnd.toISOString().slice(0, 10),
  };
}

export default async function EmployeeAttendanceTrendPage({
  params,
  searchParams,
}: {
  params: Promise<{ employeeId: string }>;
  searchParams: Promise<{ start?: string; end?: string }>;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { employeeId } = await params;
  const { start: startParam, end: endParam } = await searchParams;
  const { start, end } = defaultRange(startParam, endParam);

  const supabase = await createClient();

  const { data: employee } = await supabase
    .from("profiles")
    .select("id, full_name, job_title, departments(name)")
    .eq("id", employeeId)
    .single();

  const { data: days } = await supabase
    .from("attendance_days")
    .select("work_date, status, minutes_late, first_clock_in_at, is_manual_override, non_deductible_reason")
    .eq("employee_id", employeeId)
    .gte("work_date", start)
    .lte("work_date", end)
    .order("work_date", { ascending: false });

  // 0032: events whose recorded time was NOT simply the server clock at an accurate
  // phone clock (skewed phone, offline-queued tap, implausible offline claim).
  const { data: flaggedEvents } = await supabase
    .from("attendance_events")
    .select("id, event_type, client_captured_at, device_reported_at, clock_skew_seconds, time_flag_reason")
    .eq("employee_id", employeeId)
    .eq("time_flagged", true)
    .gte("client_captured_at", `${start}T00:00:00+03:00`)
    .lte("client_captured_at", `${end}T23:59:59.999+03:00`)
    .order("client_captured_at", { ascending: false })
    .limit(50);

  // Phase 28B: holiday / non-deductible days are ignored by the attendance-rate summary.
  const counts = groupAttendanceCounts(
    countableDays(days ?? []),
    (d) => d.status as "on_time" | "late" | "absent" | "on_leave",
    () => "employee",
  ).get("employee") ?? { onTime: 0, late: 0, absent: 0, onLeave: 0 };

  return (
    <div className="space-y-6">
      <Link href={`/admin/reports?start=${start}&end=${end}`} className="flex items-center gap-1.5 text-sm text-primary">
        <ArrowLeft size={14} />
        Back to reports
      </Link>

      <div>
        <h1 className="text-2xl font-semibold">{employee?.full_name ?? "Employee"}</h1>
        <p className="text-sm text-muted">
          {employee?.job_title ?? "—"} · {employee?.departments?.name ?? "Unassigned"}
        </p>
        <p className="text-sm text-muted">
          {start} to {end}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Card>
          <p className="text-xs text-muted">On time</p>
          <p className="text-xl font-semibold">{counts.onTime}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Late</p>
          <p className="text-xl font-semibold">{counts.late}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Absent</p>
          <p className="text-xl font-semibold">{counts.absent}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">On leave</p>
          <p className="text-xl font-semibold">{counts.onLeave}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Attendance rate</p>
          <p className="text-xl font-semibold">{attendanceRate(counts)}%</p>
        </Card>
      </div>

      {flaggedEvents && flaggedEvents.length > 0 && (
        <Card>
          <p className="text-sm font-medium">Time check ({flaggedEvents.length})</p>
          <p className="mb-2 text-xs text-muted">
            Clock events in this range whose time was not simply the server&apos;s clock. Pay uses the recorded time shown here.
          </p>
          <ul className="space-y-1.5 text-sm">
            {flaggedEvents.map((event) => (
              <li key={event.id}>
                <span className="font-medium">
                  {event.event_type === "clock_in" ? "Clock-in" : "Clock-out"} {nairobiDateString(event.client_captured_at)}{" "}
                  {formatClockTime(event.client_captured_at, true)}
                </span>
                <span className="block text-xs text-muted">
                  {describeTimeFlag(event.time_flag_reason, event.clock_skew_seconds)}
                  {event.device_reported_at && ` Phone showed ${formatClockTime(event.device_reported_at, true)}.`}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="space-y-2">
        {days?.map((day) => (
          <Card key={day.work_date} className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">
                {new Date(day.work_date + "T00:00:00Z").toLocaleDateString(undefined, {
                  timeZone: "UTC",
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                })}
              </p>
              {day.first_clock_in_at && (
                <p className="text-xs text-muted">
                  Clocked in{" "}
                  {formatClockTime(day.first_clock_in_at)}
                  {lateDetail(day) && ` — ${lateDetail(day)}`}
                </p>
              )}
              {day.is_manual_override && <p className="text-xs text-muted">Adjusted by admin</p>}
            </div>
            {isNonDeductibleDay(day) ? (
              <span className="rounded-full bg-status-green-bg px-2.5 py-1 text-xs font-medium text-status-green">
                {nonDeductibleLabel(day.non_deductible_reason)}
              </span>
            ) : (
              <StatusBadge status={day.status as Status} />
            )}
          </Card>
        ))}
        {days?.length === 0 && (
          <Card className="text-center text-muted">No attendance recorded for this range.</Card>
        )}
      </div>
    </div>
  );
}
