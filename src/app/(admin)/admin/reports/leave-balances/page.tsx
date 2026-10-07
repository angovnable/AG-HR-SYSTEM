import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { LeaveBalanceAdjuster } from "@/components/admin/leave-balance-adjuster";
import { nairobiToday } from "@/lib/payroll/period";
import { loadLeaveBalanceRows } from "@/lib/leave/report";
import { balanceStatus, balanceStatusLabel, closureShortfalls, formatDays, type BalanceStatus } from "@/lib/leave/balance";

const STATUS_CLASS: Record<BalanceStatus, string> = {
  unlimited: "text-muted",
  over: "bg-status-red-bg text-status-red",
  low: "bg-status-amber-bg text-status-amber",
  ok: "text-status-green",
};

/**
 * Phase 25 (FR-LBL-07) — organisation-wide leave balances, inside the Reports
 * module. One row per employee and leave type: allowance, adjustments, used,
 * pending, remaining. Reads the same leave_balances() definition as each
 * employee's own /me/leave page, so the two reconcile exactly.
 */
export default async function LeaveBalancesPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; department?: string }>;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { year: yearParam, department } = await searchParams;
  const currentYear = Number(nairobiToday().slice(0, 4));
  const parsedYear = Number(yearParam);
  const year = Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100 ? parsedYear : currentYear;

  const supabase = await createClient();
  const { rows, departments } = await loadLeaveBalanceRows(supabase, year, department);

  const years = [currentYear + 1, currentYear, currentYear - 1, currentYear - 2];
  const exportHref = `/api/leave-balances/export?year=${year}${department ? `&department=${encodeURIComponent(department)}` : ""}`;
  const overCount = rows.filter((r) => balanceStatus(r.remaining) === "over").length;
  const lowCount = rows.filter((r) => balanceStatus(r.remaining) === "low").length;
  // Phase 29: people a company closure pushed below zero; the admin resolves each with an adjustment.
  const shortfalls = closureShortfalls(rows);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link href="/admin/reports" className="mb-1 flex items-center gap-1 text-xs text-muted">
            <ArrowLeft size={12} /> Reports
          </Link>
          <h1 className="text-2xl font-semibold">Leave balances</h1>
          <p className="text-sm text-muted">
            {year} · remaining = allowance + adjustments − used − pending − company closure days
          </p>
        </div>
        <form method="get" className="flex flex-wrap items-center gap-2">
          <select
            name="year"
            defaultValue={year}
            aria-label="Year"
            className="h-9 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <select
            name="department"
            defaultValue={department ?? ""}
            aria-label="Department"
            className="h-9 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          >
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
            <option value="none">Unassigned</option>
          </select>
          <button type="submit" className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium">
            View
          </button>
          <a
            href={exportHref}
            className="flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium"
          >
            <Download size={14} />
            Export CSV
          </a>
        </form>
      </div>

      {(overCount > 0 || lowCount > 0) && (
        <div className="flex flex-wrap gap-2 text-xs">
          {overCount > 0 && (
            <span className="rounded-full bg-status-red-bg px-2.5 py-1 font-medium text-status-red">
              {overCount} over limit
            </span>
          )}
          {lowCount > 0 && (
            <span className="rounded-full bg-status-amber-bg px-2.5 py-1 font-medium text-status-amber">
              {lowCount} low balance
            </span>
          )}
        </div>
      )}

      {shortfalls.length > 0 && (
        <Card className="space-y-2 border-status-amber">
          <p className="text-sm font-medium">Needs attention: company closure left these balances negative</p>
          <p className="text-xs text-muted">
            Until an adjustment is added (with a reason) these employees can&apos;t submit annual leave requests. Use
            Adjust on the Annual row below.
          </p>
          <ul className="space-y-1 text-sm">
            {shortfalls.map((r) => (
              <li key={r.employeeId} className="flex flex-wrap justify-between gap-2">
                <span>
                  {r.employeeName} <span className="text-xs text-muted">· {r.department}</span>
                </span>
                <span className="tabular-nums text-status-red">
                  short by {formatDays(r.shortBy)} day{r.shortBy === 1 ? "" : "s"}
                  <span className="text-xs text-muted"> ({formatDays(r.closureDays)} closure days)</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-background text-left text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Employee</th>
                <th className="px-4 py-3 font-medium">Department</th>
                <th className="px-4 py-3 font-medium">Leave type</th>
                <th className="px-4 py-3 text-right font-medium">Allowance</th>
                <th className="px-4 py-3 text-right font-medium">Adjust.</th>
                <th className="px-4 py-3 text-right font-medium">Used</th>
                <th className="px-4 py-3 text-right font-medium">Pending</th>
                <th className="px-4 py-3 text-right font-medium">Closure</th>
                <th className="px-4 py-3 text-right font-medium">Remaining</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const status = balanceStatus(r.remaining);
                return (
                  <tr key={`${r.employeeId}-${r.leaveTypeId}`} className="border-b border-border align-top last:border-0">
                    <td className="px-4 py-3 font-medium">{r.employeeName}</td>
                    <td className="px-4 py-3 text-muted">{r.department}</td>
                    <td className="px-4 py-3">{r.leaveTypeName}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {r.isUnlimited ? "—" : formatDays(r.allowance)}
                      {r.override && <span className="ml-1 text-xs text-muted">(set)</span>}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatDays(r.adjustments)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatDays(r.approved)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatDays(r.pending)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{r.closureDays > 0 ? formatDays(r.closureDays) : "—"}</td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums">
                      {r.remaining === null ? "No limit" : formatDays(r.remaining)}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_CLASS[status]}`}>
                        {balanceStatusLabel(status)}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <LeaveBalanceAdjuster
                        employeeId={r.employeeId}
                        employeeName={r.employeeName}
                        leaveTypeId={r.leaveTypeId}
                        leaveTypeName={r.leaveTypeName}
                        year={year}
                        hasOverride={r.override}
                        currentAllowance={r.allowance}
                      />
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-muted">
                    No leave balances to show for this selection.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
