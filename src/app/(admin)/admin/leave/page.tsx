import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { LeaveBulkReview, type PendingLeaveRequest } from "@/components/admin/leave-bulk-review";

export default async function AdminLeavePage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { data: requests } = await supabase
    .from("leave_requests")
    .select(
      "id, start_date, end_date, reason, status, days_requested, admin_comment, profiles!leave_requests_employee_id_fkey(full_name), leave_types(name)",
    )
    .order("created_at", { ascending: false })
    .limit(100);

  const pending: PendingLeaveRequest[] = (requests ?? [])
    .filter((r) => r.status === "pending")
    .map((r) => ({
      id: r.id,
      employeeName: (r.profiles as unknown as { full_name: string } | null)?.full_name ?? "—",
      leaveTypeName: (r.leave_types as unknown as { name: string } | null)?.name ?? "—",
      startDate: r.start_date,
      endDate: r.end_date,
      daysRequested: r.days_requested ?? 0,
      reason: r.reason,
    }));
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
