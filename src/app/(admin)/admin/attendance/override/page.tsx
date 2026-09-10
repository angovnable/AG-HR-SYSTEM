import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { AttendanceOverrideForm } from "@/components/admin/attendance-override-form";

export default async function AttendanceOverridePage({
  searchParams,
}: {
  searchParams: Promise<{ employee?: string }>;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { employee: employeeId } = await searchParams;
  const supabase = await createClient();
  const { data: employees } = await supabase
    .from("profiles")
    .select("id, full_name")
    .eq("role", "employee")
    .order("full_name");

  const selected = employees?.find((e) => e.id === employeeId) ?? employees?.[0];

  return (
    <div className="mx-auto max-w-lg space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Override attendance</h1>
        <p className="text-sm text-muted">
          For GPS/device failures or other confirmed corrections.
        </p>
      </div>

      {!selected ? (
        <p className="text-sm text-muted">No employees yet.</p>
      ) : (
        <>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Employee</label>
            <form method="get" className="flex gap-2">
              <select
                name="employee"
                defaultValue={selected.id}
                className="h-10 flex-1 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
              >
                {employees?.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.full_name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="rounded-lg border border-border px-3 text-sm font-medium"
              >
                Switch
              </button>
            </form>
          </div>
          <AttendanceOverrideForm employeeId={selected.id} employeeName={selected.full_name} />
        </>
      )}
    </div>
  );
}
