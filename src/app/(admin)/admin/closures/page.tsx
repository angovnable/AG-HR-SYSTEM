import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { nairobiToday } from "@/lib/payroll/period";
import { ClosuresManager, type ClosureRow } from "@/components/admin/closures-manager";

/**
 * Phase 29 (FR-CLS-01..04, 08, 09) — company closure days. The admin declares
 * when the organisation is closed; those working days come off every
 * employee's annual leave. The preview before saving is computed from the same
 * holiday list and work week the database uses, so a missing holiday is
 * visible before it costs anyone a leave day.
 */
export default async function ClosuresPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const [{ data: closures }, { data: exemptions }, { data: holidays }, { data: settings }, { data: people }] =
    await Promise.all([
      supabase
        .from("company_closures")
        .select("id, name, start_date, end_date")
        .eq("organization_id", profile.organization_id)
        .order("start_date", { ascending: false }),
      supabase
        .from("closure_exemptions")
        .select("closure_id, employee_id")
        .eq("organization_id", profile.organization_id),
      supabase
        .from("public_holidays")
        .select("holiday_date, name")
        .eq("organization_id", profile.organization_id)
        .order("holiday_date"),
      supabase
        .from("organization_settings")
        .select("working_days_of_week")
        .eq("organization_id", profile.organization_id)
        .single(),
      supabase
        .from("profiles")
        .select("id, full_name")
        .eq("organization_id", profile.organization_id)
        .eq("status", "active")
        .neq("role", "super_admin")
        .order("full_name"),
    ]);

  const exemptByClosure = new Map<string, string[]>();
  for (const e of exemptions ?? []) {
    exemptByClosure.set(e.closure_id, [...(exemptByClosure.get(e.closure_id) ?? []), e.employee_id]);
  }

  const rows: ClosureRow[] = (closures ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    startDate: c.start_date,
    endDate: c.end_date,
    exemptIds: exemptByClosure.get(c.id) ?? [],
  }));

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Company closures</h1>
        <p className="text-sm text-muted">
          When the organisation is closed (for example over the year-end), the working days in the closure are taken
          from every employee&apos;s <strong>annual leave</strong> automatically. Public holidays and rest days are not
          charged. Sick and emergency leave are never touched.
        </p>
      </div>

      <ClosuresManager
        closures={rows}
        employees={(people ?? []).map((p) => ({ id: p.id, name: p.full_name }))}
        holidays={(holidays ?? []).map((h) => ({ date: h.holiday_date, name: h.name }))}
        workingDaysOfWeek={settings?.working_days_of_week ?? [1, 2, 3, 4, 5, 6]}
        today={nairobiToday()}
      />
    </div>
  );
}
