import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { LeaveRequestForm } from "@/components/employee/leave-request-form";
import { CancelLeaveButton } from "@/components/employee/cancel-leave-button";
import { nairobiToday } from "@/lib/payroll/period";
import { balanceStatus, compareLeaveTypes, formatDays } from "@/lib/leave/balance";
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
  // Annual, Sick, Emergency — always in that order.
  const balances = current
    .filter((b) => b.typeActive)
    .sort((a, b) =>
      compareLeaveTypes({ typeKey: a.leaveTypeKey, name: a.leaveTypeName }, { typeKey: b.leaveTypeKey, name: b.leaveTypeName }),
    );
  const formBalances = [...previous, ...current, ...next]
    .filter((b) => b.typeActive)
    .map((b) => ({ leaveTypeId: b.leaveTypeId, year: b.year, remaining: b.remaining }));

  // Phase 29: the dates charged to this employee as company-closure days. They explain the
  // "Company closure" line, and are not counted a second time in the request form's preview.
  const [{ data: chargeRows }, { data: closureRows }, { data: exemptRows }] = await Promise.all([
    supabase.rpc("closure_charge_dates", {
      p_from: `${currentYear - 1}-01-01`,
      p_to: `${currentYear + 1}-12-31`,
      p_employee: profile.id,
    }),
    supabase
      .from("company_closures")
      .select("id, name, start_date, end_date")
      .gte("end_date", `${currentYear}-01-01`)
      .order("start_date"),
    supabase.from("closure_exemptions").select("closure_id").eq("employee_id", profile.id),
  ]);
  const closureDates = new Set((chargeRows ?? []).map((r) => r.charge_date));
  const chargedByClosure = new Map<string, number>();
  for (const r of chargeRows ?? []) chargedByClosure.set(r.closure_id, (chargedByClosure.get(r.closure_id) ?? 0) + 1);
  const exemptFrom = new Set((exemptRows ?? []).map((r) => r.closure_id));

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
          Your balance and requests for {currentYear}. Days in a pending request are already set aside from your
          balance; they come back if the request is rejected or cancelled.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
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
                    {formatDays(b.remaining)} <span className="text-sm font-normal text-muted">remaining</span>
                    {b.pending > 0 && (
                      <span className="ml-1 text-sm font-normal text-status-amber">
                        ({formatDays(b.pending)} pending)
                      </span>
                    )}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {formatDays(b.approved)} used of {formatDays(total)} days
                  </p>
                  {b.closureDays > 0 && (
                    <p className="text-xs text-muted">
                      Company closure: {formatDays(b.closureDays)} day{b.closureDays === 1 ? "" : "s"}
                    </p>
                  )}
                </>
              )}
            </Card>
          );
        })}
        {balances.length === 0 && (
          <Card className="text-center text-sm text-muted sm:col-span-3">No leave types have been set up yet.</Card>
        )}
      </div>

      <LeaveRequestForm
        leaveTypes={balances.map((b) => ({ id: b.leaveTypeId, name: b.leaveTypeName }))}
        workingDaysOfWeek={settings?.working_days_of_week ?? [1, 2, 3, 4, 5, 6]}
        balances={formBalances}
        closureDates={[...closureDates]}
      />

      {(closureRows ?? []).length > 0 && (
        <div>
          <p className="mb-2 text-sm font-medium">Company closures</p>
          <div className="space-y-2">
            {(closureRows ?? []).map((c) => {
              const charged = chargedByClosure.get(c.id) ?? 0;
              return (
                <Card key={c.id} className="space-y-0.5">
                  <p className="text-sm font-medium">{c.name}</p>
                  <p className="text-xs text-muted">
                    {c.start_date} to {c.end_date}
                    {" · "}
                    {exemptFrom.has(c.id)
                      ? "you are working through this closure, so no leave is charged"
                      : charged > 0
                        ? `${formatDays(charged)} working day${charged === 1 ? "" : "s"} charged to your annual leave`
                        : "no annual leave charged"}
                  </p>
                </Card>
              );
            })}
          </div>
        </div>
      )}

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
