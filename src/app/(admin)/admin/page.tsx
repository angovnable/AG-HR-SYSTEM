import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { StatusBadge, type Status } from "@/components/ui/status-badge";

export default async function AdminDashboardPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const today = new Date().toISOString().slice(0, 10);

  const { data: employees } = await supabase
    .from("profiles")
    .select("id, full_name, work_location_id, work_locations(name)")
    .eq("role", "employee")
    .eq("status", "active");

  const { data: todayStatuses } = await supabase
    .from("attendance_days")
    .select("employee_id, status, minutes_late, first_clock_in_at")
    .eq("work_date", today);

  const statusByEmployee = new Map(
    (todayStatuses ?? []).map((row) => [row.employee_id, row]),
  );

  const onTimeCount =
    todayStatuses?.filter((s) => s.status === "on_time").length ?? 0;
  const lateCount =
    todayStatuses?.filter((s) => s.status === "late").length ?? 0;
  const onLeaveCount =
    todayStatuses?.filter((s) => s.status === "on_leave").length ?? 0;
  const notYetInCount =
    (employees?.length ?? 0) - onTimeCount - lateCount - onLeaveCount;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Dashboard</h1>
          <p className="text-sm text-muted">
            Live attendance for{" "}
            {new Date().toLocaleDateString(undefined, {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
          </p>
        </div>
        <a
          href="/admin/attendance/override"
          className="text-sm text-primary underline"
        >
          Override attendance
        </a>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card>
          <p className="text-sm text-muted">On time</p>
          <p className="mt-1 text-2xl font-semibold text-status-green">
            {onTimeCount}
          </p>
        </Card>
        <Card>
          <p className="text-sm text-muted">Late</p>
          <p className="mt-1 text-2xl font-semibold text-status-amber">
            {lateCount}
          </p>
        </Card>
        <Card>
          <p className="text-sm text-muted">On leave</p>
          <p className="mt-1 text-2xl font-semibold text-status-green">
            {onLeaveCount}
          </p>
        </Card>
        <Card>
          <p className="text-sm text-muted">Not yet clocked in</p>
          <p className="mt-1 text-2xl font-semibold text-status-red">
            {Math.max(notYetInCount, 0)}
          </p>
        </Card>
      </div>

      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-border bg-background text-left text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Employee</th>
                <th className="px-4 py-3 font-medium">Work location</th>
                <th className="px-4 py-3 font-medium">Clock-in</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {employees?.map((employee) => {
                const status = statusByEmployee.get(employee.id);
                const locationName = (
                  employee.work_locations as unknown as { name: string } | null
                )?.name;
                return (
                  <tr
                    key={employee.id}
                    className="border-b border-border last:border-0"
                  >
                    <td className="px-4 py-3 font-medium">
                      {employee.full_name}
                    </td>
                    <td className="px-4 py-3 text-muted">
                      {locationName ?? "Not assigned"}
                    </td>
                    <td className="px-4 py-3 text-muted">
                      {status?.first_clock_in_at
                        ? new Date(status.first_clock_in_at).toLocaleTimeString(
                            [],
                            {
                              hour: "2-digit",
                              minute: "2-digit",
                            },
                          )
                        : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        status={
                          (status?.status as Status | undefined) ?? "absent"
                        }
                      />
                    </td>
                  </tr>
                );
              })}
              {employees?.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-muted">
                    No employees yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="text-xs text-muted">
        &quot;Not yet clocked in&quot; includes anyone who genuinely hasn&apos;t
        arrived yet today, not only true absences — a day-close job that
        distinguishes the two and finalizes real Absent records is added in
        Phase 3 alongside the deduction engine that depends on it.
      </p>
    </div>
  );
}
