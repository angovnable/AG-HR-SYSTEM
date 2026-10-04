import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { StatusBadge, type Status } from "@/components/ui/status-badge";
import { isNonDeductibleDay, lateDetail, nonDeductibleLabel } from "@/lib/attendance/day-display";

export default async function AttendanceHistoryPage() {
  const profile = await requireProfile();
  const supabase = await createClient();

  const { data: days } = await supabase
    .from("attendance_days")
    .select("work_date, status, minutes_late, first_clock_in_at, is_manual_override, non_deductible_reason")
    .eq("employee_id", profile.id)
    .order("work_date", { ascending: false })
    .limit(60);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Attendance</h1>
        <p className="text-sm text-muted">Your last 60 recorded days.</p>
      </div>

      <div className="space-y-2">
        {days?.map((day) => (
          <Card key={day.work_date} className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium">
                {new Date(day.work_date).toLocaleDateString(undefined, {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                })}
              </p>
              {day.first_clock_in_at && (
                <p className="text-xs text-muted">
                  Clocked in{" "}
                  {new Date(day.first_clock_in_at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  {lateDetail(day) && ` — ${lateDetail(day)}`}
                </p>
              )}
              {day.is_manual_override && (
                <p className="text-xs text-muted">Adjusted by admin</p>
              )}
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
          <Card className="text-center text-muted">
            No attendance recorded yet.
          </Card>
        )}
      </div>

      <p className="text-xs text-muted">
        Days you weren&apos;t marked on time or late (including before you
        joined, or before a work location was assigned to you) don&apos;t
        appear here yet — absence tracking for past days that had no
        clock-in is added in Phase 3 alongside payroll.
      </p>
    </div>
  );
}
