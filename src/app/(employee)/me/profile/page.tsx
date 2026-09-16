import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import type { EmploymentType } from "@/lib/types/enums";

const EMPLOYMENT_TYPE_LABEL: Record<EmploymentType, string> = {
  permanent: "Permanent",
  contract: "Contract",
  probation: "Probation",
  intern: "Intern",
};

function formatDate(value: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export default async function EmployeeProfilePage() {
  const profile = await requireProfile();
  const supabase = await createClient();

  // profile already has department_id/position_id/reporting_manager_id/
  // employment_type/contract dates via requireProfile()'s `select("*")`
  // — resolve the display names for the linked rows.
  const [departmentResult, positionResult, managerResult] = await Promise.all([
    profile.department_id
      ? supabase.from("departments").select("name").eq("id", profile.department_id).maybeSingle()
      : Promise.resolve({ data: null }),
    profile.position_id
      ? supabase.from("positions").select("title").eq("id", profile.position_id).maybeSingle()
      : Promise.resolve({ data: null }),
    profile.reporting_manager_id
      ? supabase
          .from("profiles")
          .select("full_name")
          .eq("id", profile.reporting_manager_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const rows: { label: string; value: string }[] = [
    { label: "Full name", value: profile.full_name },
    { label: "Email", value: profile.email },
    { label: "Job title", value: profile.job_title ?? "—" },
    { label: "Department", value: departmentResult.data?.name ?? "—" },
    { label: "Position", value: positionResult.data?.title ?? "—" },
    { label: "Reporting manager", value: managerResult.data?.full_name ?? "—" },
    {
      label: "Employment type",
      value: EMPLOYMENT_TYPE_LABEL[profile.employment_type as EmploymentType],
    },
    { label: "Contract start", value: formatDate(profile.contract_start_date) },
    { label: "Contract end", value: formatDate(profile.contract_end_date) },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">My profile</h1>
        <p className="text-sm text-muted">
          Read-only — contact HR to update any of this.
        </p>
      </div>

      <Card className="divide-y divide-border">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
            <span className="text-sm text-muted">{row.label}</span>
            <span className="text-sm font-medium">{row.value}</span>
          </div>
        ))}
      </Card>
    </div>
  );
}
