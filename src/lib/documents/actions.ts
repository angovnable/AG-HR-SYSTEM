"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireProfile, requireRole } from "@/lib/auth/session";
import type { DocumentType } from "@/lib/types/enums";

type ActionResult<T = undefined> = T extends undefined
  ? { ok: true } | { ok: false; error: string }
  : { ok: true; data: T } | { ok: false; error: string };

/**
 * FR-DOC-01/03 — records an employee_documents row after the file itself
 * has already been uploaded client-side directly to the employee-documents
 * Storage bucket (see EmployeeDocumentsManager / EmployeeDocumentsUpload).
 * Same split as sendMessage()/uploadMessageImage in lib/messaging/actions.ts:
 * this action never touches file bytes, only the path storage RLS already
 * verified the caller was allowed to write.
 */
export async function recordEmployeeDocument(input: {
  employeeId: string;
  documentType: DocumentType;
  filePath: string;
  expiryDate: string | null; // "YYYY-MM-DD"
}): Promise<ActionResult> {
  const requester = await requireProfile();

  if (requester.role === "employee" && requester.id !== input.employeeId) {
    return { ok: false, error: "You can only upload documents to your own record." };
  }
  if (requester.role === "employee" && input.documentType === "warning_letter") {
    return { ok: false, error: "That document type can only be added by an administrator." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("employee_documents").insert({
    organization_id: requester.organization_id,
    profile_id: input.employeeId,
    document_type: input.documentType,
    file_path: input.filePath,
    uploaded_by: requester.id,
    expiry_date: input.expiryDate,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/employees/${input.employeeId}`);
  revalidatePath("/admin/documents");
  revalidatePath("/me/documents");
  return { ok: true };
}

/** FR-DOC-02 — Admin-only delete. Removes both the table row and the underlying object. */
export async function deleteEmployeeDocument(
  documentId: string,
  filePath: string,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { error: storageError } = await supabase.storage
    .from("employee-documents")
    .remove([filePath]);
  if (storageError) return { ok: false, error: storageError.message };

  const { error } = await supabase.from("employee_documents").delete().eq("id", documentId);
  if (error) return { ok: false, error: error.message };

  revalidatePath("/admin/employees");
  revalidatePath("/admin/documents");
  return { ok: true };
}

/** Resolves a stored file_path to a short-lived signed URL for download — same pattern as getMessageImageUrl. */
export async function getEmployeeDocumentUrl(filePath: string): Promise<ActionResult<{ url: string }>> {
  await requireProfile();
  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from("employee-documents")
    .createSignedUrl(filePath, 60 * 5);

  if (error || !data) return { ok: false, error: error?.message ?? "Could not load the document." };
  return { ok: true, data: { url: data.signedUrl } };
}

/**
 * FR-DOC-06's scheduled check, triggered manually — for backfilling a
 * missed run or testing before pg_cron (see supabase/cron-setup.sql) is
 * wired up. Restricted to Super Admin for the same reason runDayCloseNow()
 * (lib/payroll/actions.ts) is: check_expiring_documents() has no per-org
 * filter, it processes every organization in one call.
 */
export async function checkExpiringDocumentsNow(): Promise<
  { ok: true; summary: unknown } | { ok: false; error: string }
> {
  const requester = await requireProfile();
  requireRole(requester, ["super_admin"]);

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("check_expiring_documents");

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/documents");
  revalidatePath("/admin/settings");
  return { ok: true, summary: data };
}
