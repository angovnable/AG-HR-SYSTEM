import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { CreateEmployeeForm } from "@/components/admin/create-employee-form";
import type { Role } from "@/lib/types/enums";

export default async function NewEmployeePage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  // Mirrors the server-side check in createEmployee (actions.ts) — this
  // only decides what the form offers; actions.ts is what actually
  // enforces it.
  const creatableRoles: Extract<Role, "employee" | "hr_admin" | "org_admin">[] =
    profile.role === "hr_admin"
      ? ["employee"]
      : ["employee", "hr_admin", "org_admin"];

  const supabase = await createClient();
  const { data: workLocations } = await supabase
    .from("work_locations")
    .select("id, name")
    .eq("status", "active")
    .order("name");

  const [{ data: departments }, { data: positions }, { data: managers }] = await Promise.all([
    supabase.from("departments").select("id, name").eq("status", "active").order("name"),
    supabase.from("positions").select("id, department_id, title").eq("status", "active").order("title"),
    supabase.from("profiles").select("id, full_name").eq("status", "active").order("full_name"),
  ]);

  return (
    <div className="mx-auto max-w-lg space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Add employee</h1>
        <p className="text-sm text-muted">
          Creates the account and a temporary password.
        </p>
      </div>
      <CreateEmployeeForm
        creatableRoles={creatableRoles}
        workLocations={workLocations ?? []}
        departments={departments ?? []}
        positions={positions ?? []}
        managerCandidates={managers ?? []}
      />
    </div>
  );
}
