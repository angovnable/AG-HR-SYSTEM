import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { OrgStructureManager } from "@/components/admin/org-structure-manager";
import type { RowStatus } from "@/lib/types/enums";

export default async function DepartmentsPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: departments } = await supabase
    .from("departments")
    .select("id, name, parent_department_id, status")
    .order("name")
    .returns<
      { id: string; name: string; parent_department_id: string | null; status: RowStatus }[]
    >();

  const { data: positions } = await supabase
    .from("positions")
    .select("id, department_id, title, status")
    .order("title")
    .returns<{ id: string; department_id: string; title: string; status: RowStatus }[]>();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Departments & positions</h1>
        <p className="text-sm text-muted">
          Your organization&apos;s structure — used to assign employees to a
          department, position, and reporting manager.
        </p>
      </div>

      <OrgStructureManager departments={departments ?? []} positions={positions ?? []} />
    </div>
  );
}
