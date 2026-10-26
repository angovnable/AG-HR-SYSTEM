import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { EmployeeRecordForm } from "@/components/admin/employee-record-form";
import { EmployeeDocumentsManager } from "@/components/admin/employee-documents-manager";
import { ResetPasswordCard } from "@/components/admin/reset-password-card";
import { canResetPassword } from "@/lib/auth/password-reset-rules";
import { Card } from "@/components/ui/card";
import type { DocumentType, EmploymentType, Role, RowStatus } from "@/lib/types/enums";

export default async function EmployeeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: employee } = await supabase
    .from("profiles")
    .select(
      "id, full_name, email, phone, job_title, role, status, work_location_id, base_salary, department_id, position_id, reporting_manager_id, employment_type, contract_start_date, contract_end_date",
    )
    .eq("id", id)
    .maybeSingle<{
      id: string;
      full_name: string;
      email: string;
      phone: string | null;
      job_title: string | null;
      role: Role;
      status: RowStatus;
      work_location_id: string | null;
      base_salary: number | null;
      department_id: string | null;
      position_id: string | null;
      reporting_manager_id: string | null;
      employment_type: EmploymentType;
      contract_start_date: string | null;
      contract_end_date: string | null;
    }>();

  if (!employee) notFound();

  // Every department (inactive ones too) so history rows can be named; the
  // picker only offers active ones plus the employee's current one, so an
  // employee sitting in a since-deactivated department still renders.
  const { data: allDepartments } = await supabase
    .from("departments")
    .select("id, name, status")
    .order("name")
    .returns<{ id: string; name: string; status: RowStatus }[]>();
  const departments = (allDepartments ?? []).filter(
    (d) => d.status === "active" || d.id === employee.department_id,
  );

  const { data: allPositions } = await supabase
    .from("positions")
    .select("id, department_id, title, status")
    .order("title")
    .returns<{ id: string; department_id: string; title: string; status: RowStatus }[]>();
  const positions = (allPositions ?? []).filter(
    (p) => p.status === "active" || p.id === employee.position_id,
  );

  const { data: workLocations } = await supabase
    .from("work_locations")
    .select("id, name, status")
    .order("name")
    .returns<{ id: string; name: string; status: RowStatus }[]>();

  const { data: history } = await supabase
    .from("employee_department_history")
    .select(
      "id, from_department_id, to_department_id, effective_date, note, created_at, changed_by_profile:profiles!employee_department_history_changed_by_fkey(full_name)",
    )
    .eq("employee_id", id)
    .order("effective_date", { ascending: false })
    .order("created_at", { ascending: false })
    .returns<
      {
        id: string;
        from_department_id: string | null;
        to_department_id: string | null;
        effective_date: string;
        note: string | null;
        created_at: string;
        changed_by_profile: { full_name: string } | null;
      }[]
    >();
  const departmentName = new Map((allDepartments ?? []).map((d) => [d.id, d.name]));

  // Candidate managers: everyone else in the org. RLS (profiles_select)
  // already scopes this to the caller's own organization; we additionally
  // exclude the employee themselves and inactive accounts client-side
  // (the current manager stays listed even if since deactivated).
  const { data: managerCandidates } = await supabase
    .from("profiles")
    .select("id, full_name, status")
    .neq("id", id)
    .order("full_name")
    .returns<{ id: string; full_name: string; status: RowStatus }[]>();

  const { data: documents } = await supabase
    .from("employee_documents")
    .select("id, document_type, file_path, expiry_date, uploaded_at")
    .eq("profile_id", id)
    .order("uploaded_at", { ascending: false })
    .returns<
      {
        id: string;
        document_type: DocumentType;
        file_path: string;
        expiry_date: string | null;
        uploaded_at: string;
      }[]
    >();

  const managerOptions = (managerCandidates ?? []).filter(
    (m) => m.status === "active" || m.id === employee.reporting_manager_id,
  );
  const canChangeRole = profile.role === "org_admin" || profile.role === "super_admin";

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <Link
          href="/admin/employees"
          className="inline-flex items-center gap-1 text-sm text-muted hover:text-foreground"
        >
          <ArrowLeft size={14} />
          Back to employees
        </Link>
        <h1 className="mt-2 text-2xl font-semibold">{employee.full_name}</h1>
        <p className="text-sm text-muted">{employee.email}</p>
      </div>

      <Card>
        <EmployeeRecordForm
          employeeId={employee.id}
          isSelf={employee.id === profile.id}
          canChangeRole={canChangeRole}
          departments={departments}
          positions={positions}
          managerCandidates={managerOptions}
          workLocations={(workLocations ?? []).filter(
            (l) => l.status === "active" || l.id === employee.work_location_id,
          )}
          initial={{
            fullName: employee.full_name,
            phone: employee.phone,
            jobTitle: employee.job_title,
            role: employee.role,
            workLocationId: employee.work_location_id,
            baseSalary: employee.base_salary,
            status: employee.status,
            departmentId: employee.department_id,
            positionId: employee.position_id,
            reportingManagerId: employee.reporting_manager_id,
            employmentType: employee.employment_type,
            contractStartDate: employee.contract_start_date,
            contractEndDate: employee.contract_end_date,
          }}
        />
      </Card>

      {employee.id !== profile.id && employee.status === "active" && canResetPassword(profile.role, employee.role) && (
        <ResetPasswordCard employeeId={employee.id} employeeName={employee.full_name} />
      )}

      <Card className="space-y-3">
        <h2 className="text-sm font-semibold">Department history</h2>
        {(history ?? []).length === 0 ? (
          <p className="text-sm text-muted">No reallocations recorded.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {(history ?? []).map((h) => (
              <li key={h.id} className="border-t border-border pt-2 first:border-0 first:pt-0">
                <p>
                  <span className="text-muted">{h.effective_date}</span>{" "}
                  {h.from_department_id ? (departmentName.get(h.from_department_id) ?? "Unknown") : "Not assigned"}
                  {" → "}
                  {h.to_department_id ? (departmentName.get(h.to_department_id) ?? "Unknown") : "Not assigned"}
                </p>
                <p className="text-xs text-muted">
                  {h.changed_by_profile?.full_name ? `by ${h.changed_by_profile.full_name}` : "by the system"}
                  {h.note ? ` · ${h.note}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <EmployeeDocumentsManager
        employeeId={employee.id}
        organizationId={profile.organization_id}
        documents={documents ?? []}
      />
    </div>
  );
}
