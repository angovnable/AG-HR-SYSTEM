import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";

// Every tag currently written to audit_log, across attendance overrides
// (Phase 2), deduction adjust/reverse and salary changes (Phase 3), and
// leave's retroactive exemption (Phase 4) — see each lib/*/actions.ts.
// A new action tag introduced later just needs adding here for the filter
// dropdown; the query itself has no dependency on this list.
const KNOWN_ACTIONS = [
  "attendance_override",
  "salary_changed",
  "manual_deduction_created",
  "deduction_reversed",
  "leave_retroactive_exemption",
  // Phase 15 — see lib/auth/mfa-actions.ts.
  "mfa_enrolled",
  "mfa_disabled",
  "mfa_recovery_code_used",
  // Phase 17 — see supabase/migrations/0019_department_unification.sql.
  "department_reallocated",
  "role_changed",
  "employee_status_changed",
  // Phase 18 — see lib/messaging/actions.ts (sendBulkMessage).
  "bulk_message_sent",
  // Phase 19 — see supabase/migrations/0021_pay_periods.sql.
  "pay_period_closed",
  "pay_period_reopened",
  // Phase 20 — see supabase/migrations/0022_bonuses.sql.
  "bonus_awarded",
  "bonus_reversed",
  // Phase 22 — see supabase/migrations/0024_organization_branding.sql.
  "organization_branding_updated",
  "organization_logo_changed",
  "organization_logo_removed",
  // Phase 27 — see lib/leave/actions.ts (setLeaveTypeDays).
  "leave_type_days_changed",
] as const;

const ACTION_LABEL: Record<string, string> = {
  attendance_override: "Attendance override",
  salary_changed: "Salary changed",
  manual_deduction_created: "Manual deduction created",
  deduction_reversed: "Deduction reversed",
  leave_retroactive_exemption: "Leave retroactive exemption",
  mfa_enrolled: "Two-factor authentication enrolled",
  mfa_disabled: "Two-factor authentication disabled",
  mfa_recovery_code_used: "Signed in with a backup code",
  department_reallocated: "Department reallocated",
  role_changed: "Role changed",
  employee_status_changed: "Employee status changed",
  bulk_message_sent: "Bulk message sent",
  pay_period_closed: "Pay period closed",
  pay_period_reopened: "Pay period reopened",
  bonus_awarded: "Bonus awarded",
  bonus_reversed: "Bonus reversed",
  organization_branding_updated: "Branding updated",
  organization_logo_changed: "Organisation logo changed",
  organization_logo_removed: "Organisation logo removed",
  leave_type_days_changed: "Leave type days changed",
};

function formatMetadata(metadata: unknown): string {
  if (!metadata || typeof metadata !== "object") return "—";
  const entries = Object.entries(metadata as Record<string, unknown>);
  if (entries.length === 0) return "—";
  return entries.map(([key, value]) => `${key}: ${value}`).join(", ");
}

export default async function AuditTrailPage({
  searchParams,
}: {
  searchParams: Promise<{ start?: string; end?: string; action?: string }>;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { start, end, action } = await searchParams;

  const supabase = await createClient();
  let query = supabase
    .from("audit_log")
    .select(
      "id, action, target_table, target_id, reason, metadata, created_at, profiles!audit_log_actor_id_fkey(full_name)",
    )
    .order("created_at", { ascending: false })
    .limit(200);

  if (start) query = query.gte("created_at", `${start}T00:00:00Z`);
  if (end) query = query.lte("created_at", `${end}T23:59:59Z`);
  if (action) query = query.eq("action", action);

  const { data: entries } = await query;

  return (
    <div className="space-y-6">
      <Link href="/admin/reports" className="flex items-center gap-1.5 text-sm text-primary">
        <ArrowLeft size={14} />
        Back to reports
      </Link>

      <div>
        <h1 className="text-2xl font-semibold">Audit trail</h1>
        <p className="text-sm text-muted">
          FR-REP-04 — attendance overrides, salary changes, and deduction
          adjustments, with the acting Admin, timestamp, and change made.
          Entries are written server-side only and can never be edited or
          removed (see audit_log&apos;s comment in the migrations).
        </p>
      </div>

      <form method="get" className="flex flex-wrap items-end gap-2">
        <div>
          <label className="mb-1.5 block text-sm font-medium" htmlFor="start">
            From
          </label>
          <input
            id="start"
            type="date"
            name="start"
            defaultValue={start}
            className="h-9 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium" htmlFor="end">
            To
          </label>
          <input
            id="end"
            type="date"
            name="end"
            defaultValue={end}
            className="h-9 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-medium" htmlFor="action">
            Action
          </label>
          <select
            id="action"
            name="action"
            defaultValue={action ?? ""}
            className="h-9 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          >
            <option value="">All actions</option>
            {KNOWN_ACTIONS.map((a) => (
              <option key={a} value={a}>
                {ACTION_LABEL[a]}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="h-9 rounded-lg border border-border px-3 text-sm font-medium">
          Filter
        </button>
      </form>

      {/* Table — md and up */}
      <Card className="hidden overflow-hidden p-0 md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-background text-left text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3 font-medium">Admin</th>
                <th className="px-4 py-3 font-medium">Action</th>
                <th className="px-4 py-3 font-medium">Reason</th>
                <th className="px-4 py-3 font-medium">Change</th>
              </tr>
            </thead>
            <tbody>
              {entries?.map((entry) => (
                <tr key={entry.id} className="border-b border-border align-top last:border-0">
                  <td className="whitespace-nowrap px-4 py-3 text-muted">
                    {new Date(entry.created_at).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </td>
                  <td className="px-4 py-3 font-medium">
                    {(entry.profiles as unknown as { full_name: string } | null)?.full_name ?? "—"}
                  </td>
                  <td className="px-4 py-3">{ACTION_LABEL[entry.action] ?? entry.action}</td>
                  <td className="px-4 py-3 text-muted">{entry.reason ?? "—"}</td>
                  <td className="px-4 py-3 text-muted">{formatMetadata(entry.metadata)}</td>
                </tr>
              ))}
              {entries?.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-muted">
                    No audit entries for this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Card list — below md */}
      <div className="space-y-3 md:hidden">
        {entries?.map((entry) => (
          <Card key={entry.id} className="space-y-2">
            <div className="flex items-start justify-between gap-3">
              <p className="font-medium">{ACTION_LABEL[entry.action] ?? entry.action}</p>
              <p className="shrink-0 text-xs text-muted">
                {new Date(entry.created_at).toLocaleString(undefined, {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </p>
            </div>
            <p className="text-sm text-muted">
              {(entry.profiles as unknown as { full_name: string } | null)?.full_name ?? "—"}
            </p>
            {entry.reason && <p className="text-sm text-muted">Reason: {entry.reason}</p>}
            <p className="text-sm text-muted">{formatMetadata(entry.metadata)}</p>
          </Card>
        ))}
        {entries?.length === 0 && (
          <Card className="py-8 text-center text-muted">No audit entries for this filter.</Card>
        )}
      </div>
    </div>
  );
}
