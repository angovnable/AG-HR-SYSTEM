import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { LeaveBulkReview, type PendingLeaveRequest } from "@/components/admin/leave-bulk-review";
import { approvalPreview, workingDaysByYear } from "@/lib/leave/balance";
import { loadLeaveBalances } from "@/lib/leave/balances";

export default async function AdminLeavePage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { data: requests } = await supabase
    .from("leave_requests")
    .select(
      "id, organization_id, employee_id, leave_type_id, start_date, end_date, reason, status, days_requested, admin_comment, profiles!leave_requests_employee_id_fkey(full_name), leave_types(name)",
    )
    .order("created_at", { ascending: false })
    .limit(100);

  const pendingRows = (requests ?? []).filter((r) => r.status === "pending");

  // Phase 27 (request 6): next to each pending request, the employee's balance
  // before and after approving. Read from leave_balances() — the same
  // definition the employee sees — for every calendar year a request touches.
  const years = new Set<number>();
  for (const r of pendingRows) {
    for (let y = Number(r.start_date.slice(0, 4)); y <= Number(r.end_date.slice(0, 4)); y += 1) years.add(y);
  }
  const orgIds = [...new Set(pendingRows.map((r) => r.organization_id))];
  const [balancesByYear, { data: orgSettings }] = await Promise.all([
    Promise.all([...years].map(async (year) => [year, await loadLeaveBalances(supabase, year)] as const)),
    orgIds.length > 0
      ? supabase.from("organization_settings").select("organization_id, working_days_of_week").in("organization_id", orgIds)
      : Promise.resolve({ data: [] as { organization_id: string; working_days_of_week: number[] }[] }),
  ]);
  // Phase 29: closure dates already charged to each employee are not counted again as leave days.
  const closureByEmployee = new Map<string, Set<string>>();
  if (pendingRows.length > 0) {
    const starts = pendingRows.map((r) => r.start_date).sort();
    const ends = pendingRows.map((r) => r.end_date).sort();
    const { data: charged } = await supabase.rpc("closure_charge_dates", { p_from: starts[0], p_to: ends[ends.length - 1] });
    for (const c of charged ?? []) {
      if (!closureByEmployee.has(c.employee_id)) closureByEmployee.set(c.employee_id, new Set());
      closureByEmployee.get(c.employee_id)?.add(c.charge_date);
    }
  }
  const remainingIndex = new Map<string, number | null>();
  for (const [year, balances] of balancesByYear) {
    for (const b of balances) remainingIndex.set(`${b.employeeId}|${b.leaveTypeId}|${year}`, b.remaining);
  }
  const workingDays = new Map((orgSettings ?? []).map((o) => [o.organization_id, o.working_days_of_week]));

  const pending: PendingLeaveRequest[] = pendingRows.map((r) => {
    const needByYear = workingDaysByYear(
      r.start_date,
      r.end_date,
      workingDays.get(r.organization_id) ?? [1, 2, 3, 4, 5, 6],
      closureByEmployee.get(r.employee_id),
    );
    const remainingByYear = new Map<number, number | null>();
    for (const year of needByYear.keys()) {
      const key = `${r.employee_id}|${r.leave_type_id}|${year}`;
      if (remainingIndex.has(key)) remainingByYear.set(year, remainingIndex.get(key) ?? null);
    }
    return {
      id: r.id,
      employeeName: (r.profiles as unknown as { full_name: string } | null)?.full_name ?? "—",
      leaveTypeName: (r.leave_types as unknown as { name: string } | null)?.name ?? "—",
      startDate: r.start_date,
      endDate: r.end_date,
      daysRequested: r.days_requested ?? 0,
      reason: r.reason,
      balancePreview: approvalPreview(needByYear, remainingByYear),
    };
  });
  const reviewed = requests?.filter((r) => r.status !== "pending") ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Leave requests</h1>
        <p className="text-sm text-muted">{pending.length} pending</p>
      </div>

      <LeaveBulkReview pending={pending} />

      {reviewed.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-medium text-muted">Reviewed</p>
          <div className="space-y-2">
            {reviewed.map((r) => (
              <Card key={r.id} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium">
                    {(r.profiles as unknown as { full_name: string } | null)?.full_name} —{" "}
                    {(r.leave_types as unknown as { name: string } | null)?.name}
                  </p>
                  <p className="text-xs text-muted">
                    {r.start_date} to {r.end_date}
                  </p>
                </div>
                <span
                  className={
                    "text-xs font-medium capitalize " +
                    (r.status === "approved" ? "text-status-green" : "text-status-red")
                  }
                >
                  {r.status}
                </span>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
