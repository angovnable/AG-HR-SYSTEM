import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { LeaveRequestForm } from "@/components/employee/leave-request-form";
import { CancelLeaveButton } from "@/components/employee/cancel-leave-button";
import { nairobiToday } from "@/lib/payroll/period";
import { balanceStatus, formatDays } from "@/lib/leave/balance";
import { loadLeaveBalances } from "@/lib/leave/balances";

/**
 * Phase 25 — the employee's leave balances come from the SAME database
 * definition the admin report uses (leave_balances()):
 *
 *     remaining = allowance + adjustments - approved - pending
 *
 * so this page and the admin view reconcile exactly. Requests spanning
 * year-end are counted in each calendar year they touch.
 */
export default async function EmployeeLeavePage() {
  const profile = await requireProfile();
  const supabase = await createClient();
  const currentYear = Number(nairobiToday().slice(0, 4));

  const { data: settings } = await supabase
    .from("organization_settings")
    .select("working_days_of_week")
    .eq("organization_id", profile.organization_id)
    .single();

  // The form may be used for a request that touches last or next year too.
  const [previous, current, next] = await Promise.all(
    [currentYear - 1, currentYear, currentYear + 1].map((year) => loadLeaveBalances(supabase, year, profile.id)),
  );
  const balances = current.filter((b) => b.typeActive).sort((a, b) => a.leaveTypeName.localeCompare(b.leaveTypeName));
  const formBalances = [...previous, ...current, ...next]
    .filter((b) => b.typeActive)
    .map((b) => ({ leaveTypeId: b.leaveTypeId, year: b.year, remaining: b.remaining }));

  const { data: myRequests } = await supabase
    .from("leave_requests")
    .select("id, start_date, end_date, reason, status, admin_comment, days_requested, leave_types(name)")
    .eq("employee_id", profile.id)
    .order("created_at", { ascending: false });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Leave</h1>
        <p className="text-sm text-muted">
          Your balance and requests for {currentYear}. Pending requests count against your balance until they&apos;re
          decided.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {balances.map((b) => {
          const status = balanceStatus(b.remaining);
          const total = b.allowance + b.adjustments;
          return (
            <Card key={b.leaveTypeId}>
              <p className="text-xs text-muted">{b.leaveTypeName}</p>
              {b.remaining === null ? (
                <>
                  <p className="mt-1 text-lg font-semibold">No limit</p>
                  <p className="text-xs text-muted">{formatDays(b.approved)} taken this year</p>
                </>
              ) : (
                <>
                  <p
                    className={
                      "mt-1 text-lg font-semibold " +
                      (status === "over" ? "text-status-red" : status === "low" ? "text-status-amber" : "")
                    }
                  >
                    {formatDays(b.remaining)}
                  </p>
                  <p className="text-xs text-muted">of {formatDays(total)} days left</p>
                  <p className="mt-1 text-xs text-muted">
                    {formatDays(b.approved)} used
                    {b.pending > 0 && ` · ${formatDays(b.pending)} pending`}
                  </p>
                </>
              )}
            </Card>
          );
        })}
        {balances.length === 0 && (
          <Card className="col-span-2 text-center text-sm text-muted">No leave types have been set up yet.</Card>
        )}
      </div>

      <LeaveRequestForm
        leaveTypes={balances.map((b) => ({ id: b.leaveTypeId, name: b.leaveTypeName }))}
        workingDaysOfWeek={settings?.working_days_of_week ?? [1, 2, 3, 4, 5, 6]}
        balances={formBalances}
      />

      <div>
        <p className="mb-2 text-sm font-medium">Your requests</p>
        <div className="space-y-2">
          {myRequests?.map((r) => (
            <Card key={r.id} className="space-y-1">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium">
                  {(r.leave_types as unknown as { name: string } | null)?.name} — {r.start_date} to {r.end_date}
                </p>
                <span
                  className={
                    "text-xs font-medium capitalize " +
                    (r.status === "approved"
                      ? "text-status-green"
                      : r.status === "rejected"
                        ? "text-status-red"
                        : r.status === "cancelled"
                          ? "text-muted"
                          : "text-status-amber")
                  }
                >
                  {r.status}
                </span>
              </div>
              <p className="text-xs text-muted">
                {formatDays(Number(r.days_requested ?? 0))} working day{Number(r.days_requested ?? 0) === 1 ? "" : "s"}
                {" · "}
                {r.reason}
              </p>
              {r.admin_comment && <p className="text-xs text-muted">Admin: {r.admin_comment}</p>}
              {r.status === "pending" && <CancelLeaveButton requestId={r.id} />}
            </Card>
          ))}
          {myRequests?.length === 0 && (
            <Card className="text-center text-sm text-muted">No leave requests yet.</Card>
          )}
        </div>
      </div>
    </div>
  );
}
