import { notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { StatusBadge } from "@/components/ui/status-badge";
import { DisciplinaryCaseDetail } from "@/components/admin/disciplinary-case-detail";
import { CASE_TYPE_LABEL } from "@/lib/disciplinary/types";

type Case = {
  id: string;
  profile_id: string;
  raised_by: string;
  case_type: "warning" | "show_cause" | "hearing";
  status: "open" | "resolved";
  description: string;
  resolution: string | null;
  resolved_at: string | null;
  resolved_by: string | null;
  created_at: string;
};

type CaseDocument = {
  id: string;
  file_path: string;
  uploaded_by: string;
  uploaded_at: string;
};

export default async function DisciplinaryCaseDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: kase } = await supabase
    .from("disciplinary_cases")
    .select(
      "id, profile_id, raised_by, case_type, status, description, resolution, resolved_at, resolved_by, created_at",
    )
    .eq("id", id)
    .single<Case>();

  if (!kase) notFound();

  // Employee name.
  const { data: employee } = await supabase
    .from("profiles")
    .select("id, full_name")
    .eq("id", kase.profile_id)
    .single<{ id: string; full_name: string }>();

  // Who raised the case.
  const { data: raiser } = await supabase
    .from("profiles")
    .select("id, full_name")
    .eq("id", kase.raised_by)
    .single<{ id: string; full_name: string }>();

  // Who resolved (may differ from raiser).
  let resolverName: string | null = null;
  if (kase.resolved_by) {
    const { data: resolver } = await supabase
      .from("profiles")
      .select("full_name")
      .eq("id", kase.resolved_by)
      .single<{ full_name: string }>();
    resolverName = resolver?.full_name ?? null;
  }

  // Attachments.
  const { data: documents } = await supabase
    .from("disciplinary_case_documents")
    .select("id, file_path, uploaded_by, uploaded_at")
    .eq("case_id", id)
    .order("uploaded_at", { ascending: true })
    .returns<CaseDocument[]>();

  // Resolve uploader names.
  const uploaderIds = [...new Set((documents ?? []).map((d) => d.uploaded_by))];
  const { data: uploaders } =
    uploaderIds.length > 0
      ? await supabase.from("profiles").select("id, full_name").in("id", uploaderIds)
      : { data: [] as { id: string; full_name: string }[] };
  const uploaderNameById = new Map((uploaders ?? []).map((u) => [u.id, u.full_name]));

  const enrichedDocs = (documents ?? []).map((d) => ({
    ...d,
    uploader_name: uploaderNameById.get(d.uploaded_by) ?? "Unknown",
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-4">
        <div className="flex-1">
          <div className="flex items-center gap-3">
            <Link href="/admin/disciplinary" className="text-sm text-muted hover:text-foreground">
              ← Disciplinary
            </Link>
          </div>
          <h1 className="mt-1 text-2xl font-semibold">
            {CASE_TYPE_LABEL[kase.case_type]} — {employee?.full_name ?? "Unknown Employee"}
          </h1>
          <p className="text-sm text-muted">
            Raised {new Date(kase.created_at).toLocaleDateString("en-GB", {
              day: "2-digit",
              month: "short",
              year: "numeric",
            })}{" "}
            by {raiser?.full_name ?? "Unknown"}
          </p>
        </div>
        <StatusBadge status={kase.status as "open" | "resolved"} />
      </div>

      <DisciplinaryCaseDetail
        kase={kase}
        employeeName={employee?.full_name ?? "Unknown Employee"}
        resolverName={resolverName}
        documents={enrichedDocs}
        organizationId={profile.organization_id}
      />
    </div>
  );
}
