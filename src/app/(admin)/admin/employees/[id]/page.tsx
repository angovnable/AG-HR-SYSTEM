import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { EmployeeOrgInfoForm } from "@/components/admin/employee-org-info-form";
import { EmployeeDocumentsManager } from "@/components/admin/employee-documents-manager";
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
      "id, full_name, email, role, department_id, position_id, reporting_manager_id, employment_type, contract_start_date, contract_end_date",
    )
    .eq("id", id)
    .maybeSingle<{
      id: string;
      full_name: string;
      email: string;
      role: Role;
      department_id: string | null;
      position_id: string | null;
      reporting_manager_id: string | null;
      employment_type: EmploymentType;
      contract_start_date: string | null;
      contract_end_date: string | null;
    }>();

  if (!employee) notFound();

  const { data: departments } = await supabase
    .from("departments")
    .select("id, name")
    .eq("status", "active")
    .order("name")
    .returns<{ id: string; name: string }[]>();

  const { data: positions } = await supabase
    .from("positions")
    .select("id, department_id, title")
    .eq("status", "active")
    .order("title")
    .returns<{ id: string; department_id: string; title: string }[]>();

  // Candidate managers: everyone else in the org. RLS (profiles_select)
  // already scopes this to the caller's own organization; we additionally
  // exclude the employee themselves and inactive accounts client-side.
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

  return (
    <div className="mx-auto max-w-lg space-y-6">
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
        <EmployeeOrgInfoForm
          employeeId={employee.id}
          departments={departments ?? []}
          positions={positions ?? []}
          managerCandidates={(managerCandidates ?? []).filter((m) => m.status === "active")}
          initial={{
            departmentId: employee.department_id,
            positionId: employee.position_id,
            reportingManagerId: employee.reporting_manager_id,
            employmentType: employee.employment_type,
            contractStartDate: employee.contract_start_date,
            contractEndDate: employee.contract_end_date,
          }}
        />
      </Card>

      <EmployeeDocumentsManager
        employeeId={employee.id}
        organizationId={profile.organization_id}
        documents={documents ?? []}
      />
    </div>
  );
}
