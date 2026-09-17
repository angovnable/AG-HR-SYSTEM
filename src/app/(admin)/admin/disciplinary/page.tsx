import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { DisciplinaryCasesManager } from "@/components/admin/disciplinary-cases-manager";

type CaseRow = {
  id: string;
  profile_id: string;
  case_type: "warning" | "show_cause" | "hearing";
  status: "open" | "resolved";
  description: string;
  created_at: string;
  resolved_at: string | null;
};

export default async function AdminDisciplinaryPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: cases } = await supabase
    .from("disciplinary_cases")
    .select("id, profile_id, case_type, status, description, created_at, resolved_at")
    .order("created_at", { ascending: false })
    .returns<CaseRow[]>();

  // Resolve employee names in one query rather than N+1.
  const profileIds = [...new Set((cases ?? []).map((c) => c.profile_id))];
  const { data: employees } =
    profileIds.length > 0
      ? await supabase
          .from("profiles")
          .select("id, full_name")
          .in("id", profileIds)
      : { data: [] as { id: string; full_name: string }[] };

  const nameById = new Map((employees ?? []).map((e) => [e.id, e.full_name]));

  const enrichedCases = (cases ?? []).map((c) => ({
    ...c,
    employee_name: nameById.get(c.profile_id) ?? "Unknown",
  }));

  // All active employees for the "raise case" form.
  const { data: allEmployees } = await supabase
    .from("profiles")
    .select("id, full_name")
    .eq("role", "employee")
    .eq("status", "active")
    .order("full_name")
    .returns<{ id: string; full_name: string }[]>();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Disciplinary</h1>
        <p className="text-sm text-muted">
          Raise and manage disciplinary cases. Visible to HR administrators and organisation
          administrators only — employees and managers have no access to this section.
        </p>
      </div>

      <DisciplinaryCasesManager
        cases={enrichedCases}
        employees={allEmployees ?? []}
      />
    </div>
  );
}
