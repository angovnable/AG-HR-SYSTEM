import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { ExpiringDocumentsView } from "@/components/admin/expiring-documents-view";
import type { DocumentType } from "@/lib/types/enums";

export default async function DocumentsPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: settings } = await supabase
    .from("organization_settings")
    .select("document_expiry_alert_days")
    .eq("organization_id", profile.organization_id)
    .single();

  const windowDays = settings?.document_expiry_alert_days ?? 30;
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const horizonDate = new Date(now);
  horizonDate.setDate(horizonDate.getDate() + windowDays);
  const horizon = horizonDate.toISOString().slice(0, 10);

  const { data: documentRows } = await supabase
    .from("employee_documents")
    .select("id, profile_id, document_type, file_path, expiry_date")
    .not("expiry_date", "is", null)
    .gte("expiry_date", today)
    .lte("expiry_date", horizon)
    .order("expiry_date")
    .returns<
      {
        id: string;
        profile_id: string;
        document_type: DocumentType;
        file_path: string;
        expiry_date: string;
      }[]
    >();

  const { data: contractRows } = await supabase
    .from("profiles")
    .select("id, full_name, contract_end_date")
    .neq("employment_type", "permanent")
    .not("contract_end_date", "is", null)
    .gte("contract_end_date", today)
    .lte("contract_end_date", horizon)
    .order("contract_end_date")
    .returns<{ id: string; full_name: string; contract_end_date: string }[]>();

  // Documents don't carry the employee's name directly — resolve it via
  // a second query (RLS already scopes both to this organization), same
  // merge-client-side approach the departments page uses for positions.
  const profileIds = [...new Set((documentRows ?? []).map((d) => d.profile_id))];
  const { data: names } =
    profileIds.length > 0
      ? await supabase
          .from("profiles")
          .select("id, full_name")
          .in("id", profileIds)
          .returns<{ id: string; full_name: string }[]>()
      : { data: [] as { id: string; full_name: string }[] };
  const nameById = new Map((names ?? []).map((n) => [n.id, n.full_name]));

  const documents = (documentRows ?? []).map((d) => ({
    id: d.id,
    full_name: nameById.get(d.profile_id) ?? "Unknown",
    document_type: d.document_type,
    file_path: d.file_path,
    expiry_date: d.expiry_date,
  }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Documents</h1>
        <p className="text-sm text-muted">
          Everything expiring within the next {windowDays} days — the
          same window used for the automatic notification (adjustable on{" "}
          <a href="/admin/settings" className="text-primary underline">
            Settings
          </a>
          ).
        </p>
      </div>

      <ExpiringDocumentsView
        documents={documents}
        contracts={contractRows ?? []}
        windowDays={windowDays}
      />
    </div>
  );
}
