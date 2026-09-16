import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { EmployeeDocumentsList } from "@/components/employee/employee-documents-list";
import type { DocumentType } from "@/lib/types/enums";

export default async function MyDocumentsPage() {
  const profile = await requireProfile();

  const supabase = await createClient();
  // RLS (employee_documents_select) already scopes this to the caller's
  // own row and excludes the hr_admin/org_admin-only warning_letter type.
  const { data: documents } = await supabase
    .from("employee_documents")
    .select("id, document_type, file_path, expiry_date, uploaded_at")
    .eq("profile_id", profile.id)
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
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Documents</h1>
        <p className="text-sm text-muted">
          Your ID, certificates, contracts, and payslips on file. You can
          also add your own — HR will be notified if anything you upload
          an expiry date for is about to expire.
        </p>
      </div>

      <EmployeeDocumentsList
        employeeId={profile.id}
        organizationId={profile.organization_id}
        documents={documents ?? []}
      />
    </div>
  );
}
