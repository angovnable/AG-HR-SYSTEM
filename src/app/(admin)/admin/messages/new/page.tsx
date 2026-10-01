import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { NewConversationForm } from "@/components/admin/new-conversation-form";
import type { Recipient } from "@/lib/recipients/selection";

export default async function NewConversationPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);
  const supabase = await createClient();

  // Active employees of the admin's organization (RLS-scoped). Department
  // names come from department_id (the legacy text column is frozen). The
  // bulk-send database function re-validates every id, so this list is a
  // convenience for the picker, not a trust boundary.
  const [{ data: people }, { data: departments }, { data: workLocations }] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, job_title, role, department_id, work_location_id")
      .eq("role", "employee")
      .eq("status", "active")
      .order("full_name")
      .returns<Recipient[]>(),
    supabase.from("departments").select("id, name").eq("status", "active").order("name"),
    supabase.from("work_locations").select("id, name").eq("status", "active").order("name"),
  ]);

  const departmentName = new Map((departments ?? []).map((d) => [d.id, d.name]));
  const recipients = people ?? [];
  const employees = recipients.map((p) => ({
    id: p.id,
    full_name: p.full_name,
    department: p.department_id ? (departmentName.get(p.department_id) ?? null) : null,
  }));

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">New conversation</h1>
      <NewConversationForm
        employees={employees}
        departments={departments ?? []}
        organizationId={profile.organization_id}
        recipients={recipients}
        workLocations={workLocations ?? []}
      />
    </div>
  );
}
