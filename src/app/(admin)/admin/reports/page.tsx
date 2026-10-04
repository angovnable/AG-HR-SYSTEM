import Link from "next/link";
import { countableDays } from "@/lib/attendance/day-display";
import { CalendarDays, Download, ScrollText, Target } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { loadDepartmentResolver } from "@/lib/org-structure/department-history";
import {
  attendanceRate,
  groupAttendanceCounts,
  type AttendanceStatus,
} from "@/lib/reports/attendance-summary";

/** Same "no param -> current calendar month" default as /admin/payroll. */
function defaultRange(startParam?: string, endParam?: string) {
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
  const monthEnd = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 0));
  return {
    start: startParam ?? monthStart.toISOString().slice(0, 10),
    end: endParam ?? monthEnd.toISOString().slice(0, 10),
  };
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ start?: string; end?: string }>;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { start: startParam, end: endParam } = await searchParams;
  const { start, end } = defaultRange(startParam, endParam);

  const supabase = await createClient();

  const { data: employees } = await supabase
    .from("profiles")
    .select("id, full_name, department_id, departments(name)")
    .eq("role", "employee")
    .order("full_name");

  const { data: days } = await supabase
    .from("attendance_days")
    .select("employee_id, status, work_date, non_deductible_reason")
    .gte("work_date", start)
    .lte("work_date", end);

  // FR-EMP-05: each attendance day is grouped under the department the
  // employee belonged to ON THAT DATE, so reallocating someone never
  // rewrites past reports.
  const resolver = await loadDepartmentResolver(supabase);
  const currentDepartmentId = new Map((employees ?? []).map((e) => [e.id, e.department_id]));
  // Phase 28B: holiday / non-deductible days are ignored by the attendance summary.
  const rows = countableDays(days ?? []).map((d) => ({
    status: d.status as AttendanceStatus,
    department:
      resolver.nameOn(d.employee_id, currentDepartmentId.get(d.employee_id) ?? null, d.work_date) ?? "Unassigned",
  }));

  const byDepartment = groupAttendanceCounts(
    rows,
    (r) => r.status,
    (r) => r.department,
  );
  const overall = groupAttendanceCounts(
    rows,
    (r) => r.status,
    () => "overall",
  ).get("overall") ?? { onTime: 0, late: 0, absent: 0, onLeave: 0 };

  const departmentRows = Array.from(byDepartment.entries()).sort(([a], [b]) => a.localeCompare(b));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Reports</h1>
          <p className="text-sm text-muted">
            {start} to {end}
          </p>
        </div>
        <form method="get" className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            name="start"
            defaultValue={start}
            className="h-9 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          />
          <span className="text-sm text-muted">to</span>
          <input
            type="date"
            name="end"
            defaultValue={end}
            className="h-9 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          />
          <button type="submit" className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium">
            View
          </button>
        </form>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <p className="text-xs text-muted">On time</p>
          <p className="text-xl font-semibold">{overall.onTime}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Late</p>
          <p className="text-xl font-semibold">{overall.late}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Absent</p>
          <p className="text-xl font-semibold">{overall.absent}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Attendance rate</p>
          <p className="text-xl font-semibold">{attendanceRate(overall)}%</p>
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <a
          href={`/api/attendance/export?start=${start}&end=${end}`}
          className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium"
        >
          <Download size={14} />
          Export attendance CSV
        </a>
        <a
          href={`/api/payroll/export?start=${start}&end=${end}`}
          className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium"
        >
          <Download size={14} />
          Export payroll CSV
        </a>
        <Link
          href="/admin/reports/audit"
          className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium"
        >
          <ScrollText size={14} />
          Audit trail
        </Link>
        <Link
          href="/admin/reports/performance"
          className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium"
        >
          <Target size={14} />
          Performance
        </Link>
        <Link
          href="/admin/reports/leave-balances"
          className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium"
        >
          <CalendarDays size={14} />
          Leave balances
        </Link>
      </div>

      <div>
        <h2 className="mb-3 text-lg font-semibold">Attendance trend by department</h2>

        {/* Table — md and up */}
        <Card className="hidden overflow-hidden p-0 md:block">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-background text-left text-xs uppercase text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Department</th>
                  <th className="px-4 py-3 font-medium text-right">On time</th>
                  <th className="px-4 py-3 font-medium text-right">Late</th>
                  <th className="px-4 py-3 font-medium text-right">Absent</th>
                  <th className="px-4 py-3 font-medium text-right">On leave</th>
                  <th className="px-4 py-3 font-medium text-right">Attendance rate</th>
                </tr>
              </thead>
              <tbody>
                {departmentRows.map(([department, counts]) => (
                  <tr key={department} className="border-b border-border last:border-0">
                    <td className="px-4 py-3 font-medium">{department}</td>
                    <td className="px-4 py-3 text-right">{counts.onTime}</td>
                    <td className="px-4 py-3 text-right">{counts.late}</td>
                    <td className="px-4 py-3 text-right">{counts.absent}</td>
                    <td className="px-4 py-3 text-right">{counts.onLeave}</td>
                    <td className="px-4 py-3 text-right">{attendanceRate(counts)}%</td>
                  </tr>
                ))}
                {departmentRows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted">
                      No attendance recorded for this range.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Card list — below md */}
        <div className="space-y-3 md:hidden">
          {departmentRows.map(([department, counts]) => (
            <Card key={department} className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="font-medium">{department}</p>
                <span className="text-sm text-muted">{attendanceRate(counts)}% rate</span>
              </div>
              <dl className="grid grid-cols-4 gap-2 text-center text-sm">
                <div>
                  <dt className="text-xs text-muted">On time</dt>
                  <dd>{counts.onTime}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Late</dt>
                  <dd>{counts.late}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Absent</dt>
                  <dd>{counts.absent}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">On leave</dt>
                  <dd>{counts.onLeave}</dd>
                </div>
              </dl>
            </Card>
          ))}
          {departmentRows.length === 0 && (
            <Card className="py-8 text-center text-muted">No attendance recorded for this range.</Card>
          )}
        </div>
      </div>

      <div>
        <h2 className="mb-3 text-lg font-semibold">Individual attendance trend</h2>

        {/* Table — md and up */}
        <Card className="hidden overflow-hidden p-0 md:block">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-background text-left text-xs uppercase text-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Employee</th>
                  <th className="px-4 py-3 font-medium">Department</th>
                  <th className="px-4 py-3 font-medium" />
                </tr>
              </thead>
              <tbody>
                {employees?.map((employee) => (
                  <tr key={employee.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-3 font-medium">{employee.full_name}</td>
                    <td className="px-4 py-3">{employee.departments?.name ?? "—"}</td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/admin/reports/employee/${employee.id}?start=${start}&end=${end}`}
                        className="text-sm text-primary underline"
                      >
                        View trend
                      </Link>
                    </td>
                  </tr>
                ))}
                {employees?.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-4 py-8 text-center text-muted">
                      No employees yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Card list — below md */}
        <div className="space-y-3 md:hidden">
          {employees?.map((employee) => (
            <Card key={employee.id} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{employee.full_name}</p>
                <p className="truncate text-xs text-muted">{employee.departments?.name ?? "—"}</p>
              </div>
              <Link
                href={`/admin/reports/employee/${employee.id}?start=${start}&end=${end}`}
                className="shrink-0 text-sm text-primary underline"
              >
                View trend
              </Link>
            </Card>
          ))}
          {employees?.length === 0 && (
            <Card className="py-8 text-center text-muted">No employees yet.</Card>
          )}
        </div>
      </div>
    </div>
  );
}
