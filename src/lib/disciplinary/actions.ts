"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import type { Role } from "@/lib/types/enums";

type ActionResult<T = undefined> = T extends undefined
  ? { ok: true } | { ok: false; error: string }
  : { ok: true; data: T } | { ok: false; error: string };

// FR-DISC-01/05 — visibility is hr_admin/org_admin/super_admin only.
// No employee self-service, no manager access.
const STAFF_ROLES: Role[] = ["org_admin", "hr_admin", "super_admin"];

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

/** Write an audit_log row — every disciplinary mutation records here. */
async function writeAuditLog(input: {
  organizationId: string;
  actorId: string;
  action: string;
  targetTable: string;
  targetId: string;
  reason?: string;
  // Json is the Supabase-codegen type for jsonb columns.
  // Record<string, unknown> is structurally compatible but needs the cast below.
  metadata?: Record<string, unknown> | null;
}) {
  const supabase = await createClient();
  await supabase.from("audit_log").insert({
    organization_id: input.organizationId,
    actor_id: input.actorId,
    action: input.action,
    target_table: input.targetTable,
    target_id: input.targetId,
    reason: input.reason ?? null,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    metadata: (input.metadata ?? null) as any,
  });
  // Audit log failures are intentionally not surfaced to callers —
  // the primary action already succeeded; a silent log failure is
  // preferable to rolling back the HR workflow.
}

// ------------------------------------------------------------------
// FR-DISC-01 — Raise a disciplinary case
// ------------------------------------------------------------------

/**
 * Creates a new disciplinary case against an employee.
 * Requires hr_admin/org_admin/super_admin.
 * Writes a 'disciplinary_case_raised' audit_log entry.
 */
export async function raiseDisciplinaryCase(input: {
  profileId: string;
  caseType: "warning" | "show_cause" | "hearing";
  description: string;
}): Promise<ActionResult<{ caseId: string }>> {
  const requester = await requireProfile();
  requireRole(requester, STAFF_ROLES);

  if (!input.description.trim()) {
    return { ok: false, error: "Provide a description of the disciplinary matter." };
  }

  const supabase = await createClient();

  // Verify employee is in same org (RLS will also block this, but a
  // readable error is friendlier than a generic Postgres policy violation).
  const { data: employee } = await supabase
    .from("profiles")
    .select("id, organization_id, full_name")
    .eq("id", input.profileId)
    .single();

  if (!employee || employee.organization_id !== requester.organization_id) {
    return { ok: false, error: "Employee not found in your organisation." };
  }

  const { data: newCase, error } = await supabase
    .from("disciplinary_cases")
    .insert({
      organization_id: requester.organization_id,
      profile_id: input.profileId,
      raised_by: requester.id,
      case_type: input.caseType,
      status: "open",
      description: input.description.trim(),
    })
    .select("id")
    .single();

  if (error || !newCase) {
    return { ok: false, error: error?.message ?? "Failed to raise case." };
  }

  await writeAuditLog({
    organizationId: requester.organization_id,
    actorId: requester.id,
    action: "disciplinary_case_raised",
    targetTable: "disciplinary_cases",
    targetId: newCase.id,
    reason: `Case type: ${input.caseType}`,
    metadata: {
      subject_profile_id: input.profileId,
      subject_name: employee.full_name,
      case_type: input.caseType,
    },
  });

  revalidatePath("/admin/disciplinary");
  revalidatePath(`/admin/disciplinary/${newCase.id}`);
  return { ok: true, data: { caseId: newCase.id } };
}

// ------------------------------------------------------------------
// FR-DISC-02/03 — Resolve a disciplinary case
// ------------------------------------------------------------------

/**
 * Marks a case as resolved and records the outcome.
 * Requires hr_admin/org_admin/super_admin.
 * Writes a 'disciplinary_case_resolved' audit_log entry.
 */
export async function resolveDisciplinaryCase(input: {
  caseId: string;
  resolution: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, STAFF_ROLES);

  if (!input.resolution.trim()) {
    return { ok: false, error: "Provide the resolution / hearing outcome before resolving." };
  }

  const supabase = await createClient();

  // Confirm the case exists and belongs to this org.
  const { data: existing } = await supabase
    .from("disciplinary_cases")
    .select("id, organization_id, status, profile_id, case_type")
    .eq("id", input.caseId)
    .single();

  if (!existing || existing.organization_id !== requester.organization_id) {
    return { ok: false, error: "Case not found." };
  }
  if (existing.status === "resolved") {
    return { ok: false, error: "This case is already resolved." };
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from("disciplinary_cases")
    .update({
      status: "resolved",
      resolution: input.resolution.trim(),
      resolved_at: now,
      resolved_by: requester.id,
    })
    .eq("id", input.caseId);

  if (error) return { ok: false, error: error.message };

  await writeAuditLog({
    organizationId: requester.organization_id,
    actorId: requester.id,
    action: "disciplinary_case_resolved",
    targetTable: "disciplinary_cases",
    targetId: input.caseId,
    reason: input.resolution.trim(),
    metadata: {
      subject_profile_id: existing.profile_id,
      case_type: existing.case_type,
    },
  });

  revalidatePath("/admin/disciplinary");
  revalidatePath(`/admin/disciplinary/${input.caseId}`);
  return { ok: true };
}

// ------------------------------------------------------------------
// FR-DISC-04 — Attach a document to a case (record path after upload)
// ------------------------------------------------------------------

/**
 * Records a file attachment against a disciplinary case.
 * The file itself is uploaded client-side to the employee-documents bucket
 * (same split as EmployeeDocumentsManager: the action never touches bytes,
 * only the resulting path). Storage RLS must permit the write first.
 *
 * Writes a 'disciplinary_doc_attached' audit_log entry.
 */
export async function recordCaseDocument(input: {
  caseId: string;
  filePath: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, STAFF_ROLES);

  const supabase = await createClient();

  // Verify the case is in the requester's org.
  const { data: kase } = await supabase
    .from("disciplinary_cases")
    .select("id, organization_id")
    .eq("id", input.caseId)
    .single();

  if (!kase || kase.organization_id !== requester.organization_id) {
    return { ok: false, error: "Case not found." };
  }

  const { error } = await supabase.from("disciplinary_case_documents").insert({
    case_id: input.caseId,
    organization_id: kase.organization_id,
    file_path: input.filePath,
    uploaded_by: requester.id,
  });

  if (error) return { ok: false, error: error.message };

  await writeAuditLog({
    organizationId: kase.organization_id,
    actorId: requester.id,
    action: "disciplinary_doc_attached",
    targetTable: "disciplinary_case_documents",
    targetId: input.caseId,
    metadata: { file_path: input.filePath },
  });

  revalidatePath(`/admin/disciplinary/${input.caseId}`);
  return { ok: true };
}

// ------------------------------------------------------------------
// FR-DISC-04 — Generate signed URL for a case attachment
// ------------------------------------------------------------------

/**
 * Returns a short-lived signed URL for a disciplinary case attachment.
 * Uses the same employee-documents Storage bucket + createSignedUrl pattern
 * as getEmployeeDocumentUrl() (lib/documents/actions.ts).
 */
export async function getDisciplinaryCaseDocumentUrl(
  filePath: string,
): Promise<ActionResult<{ url: string }>> {
  const requester = await requireProfile();
  requireRole(requester, STAFF_ROLES);

  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from("employee-documents")
    .createSignedUrl(filePath, 60 * 5); // 5-minute signed URL

  if (error || !data) {
    return { ok: false, error: error?.message ?? "Could not load the document." };
  }
  return { ok: true, data: { url: data.signedUrl } };
}

// ------------------------------------------------------------------
// FR-DISC-05 — Update case description (before resolved)
// ------------------------------------------------------------------

export async function updateCaseDescription(input: {
  caseId: string;
  description: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, STAFF_ROLES);

  if (!input.description.trim()) {
    return { ok: false, error: "Description cannot be empty." };
  }

  const supabase = await createClient();

  const { data: kase } = await supabase
    .from("disciplinary_cases")
    .select("id, organization_id, status")
    .eq("id", input.caseId)
    .single();

  if (!kase || kase.organization_id !== requester.organization_id) {
    return { ok: false, error: "Case not found." };
  }
  if (kase.status === "resolved") {
    return { ok: false, error: "Cannot edit a resolved case." };
  }

  const { error } = await supabase
    .from("disciplinary_cases")
    .update({ description: input.description.trim() })
    .eq("id", input.caseId);

  if (error) return { ok: false, error: error.message };

  revalidatePath(`/admin/disciplinary/${input.caseId}`);
  return { ok: true };
}
