import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { LeaveRequestForm } from "@/components/employee/leave-request-form";
import { CancelLeaveButton } from "@/components/employee/cancel-leave-button";

export default async function EmployeeLeavePage() {
  const profile = await requireProfile();
  const supabase = await createClient();

  const { data: leaveTypes } = await supabase
    .from("leave_types")
    .select("id, name, annual_entitlement_days")
    .eq("status", "active")
    .order("name");

  const { data: settings } = await supabase
    .from("organization_settings")
    .select("working_days_of_week")
    .eq("organization_id", profile.organization_id)
    .single();

  const currentYear = new Date().getFullYear();
  const { data: approvedThisYear } = await supabase
    .from("leave_requests")
    .select("leave_type_id, days_requested")
    .eq("employee_id", profile.id)
    .eq("status", "approved")
    .gte("start_date", `${currentYear}-01-01`)
    .lte("start_date", `${currentYear}-12-31`);

  const usedByType = new Map<string, number>();
  for (const r of approvedThisYear ?? []) {
    usedByType.set(r.leave_type_id, (usedByType.get(r.leave_type_id) ?? 0) + Number(r.days_requested ?? 0));
  }

  const { data: myRequests } = await supabase
    .from("leave_requests")
    .select("id, start_date, end_date, reason, status, admin_comment, days_requested, leave_types(name)")
    .eq("employee_id", profile.id)
    .order("created_at", { ascending: false });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Leave</h1>
        <p className="text-sm text-muted">Your balance and requests for {currentYear}.</p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        {leaveTypes?.map((type) => {
          const used = usedByType.get(type.id) ?? 0;
          const remaining = Number(type.annual_entitlement_days) - used;
          return (
            <Card key={type.id}>
              <p className="text-xs text-muted">{type.name}</p>
              <p className="mt-1 text-lg font-semibold">{remaining}</p>
              <p className="text-xs text-muted">
                of {type.annual_entitlement_days} days left
              </p>
            </Card>
          );
        })}
      </div>

      <LeaveRequestForm
        leaveTypes={leaveTypes ?? []}
        workingDaysOfWeek={settings?.working_days_of_week ?? [1, 2, 3, 4, 5, 6]}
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
              <p className="text-xs text-muted">{r.reason}</p>
              {r.admin_comment && (
                <p className="text-xs text-muted">Admin: {r.admin_comment}</p>
              )}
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
