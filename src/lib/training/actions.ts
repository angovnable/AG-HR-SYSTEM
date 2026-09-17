"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import type { Role, TrainingStatus } from "@/lib/types/enums";

type ActionResult<T = undefined> = T extends undefined
  ? { ok: true } | { ok: false; error: string }
  : { ok: true; data: T } | { ok: false; error: string };

const STAFF_ROLES: Role[] = ["org_admin", "hr_admin", "super_admin"];

// -------------------------------------------------------------------
// Training sessions (FR-TRN-01) — Admin/HR-only, per the Extension
// Guide (no employee self-enrollment in this phase).
// -------------------------------------------------------------------

export async function createTraining(input: {
  title: string;
  description?: string;
  scheduledDate: string; // "YYYY-MM-DD"
  cost?: number | null;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, STAFF_ROLES);

  if (!input.title.trim()) {
    return { ok: false, error: "Enter a training title." };
  }
  if (!input.scheduledDate) {
    return { ok: false, error: "Choose a date for this session." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("trainings").insert({
    organization_id: requester.organization_id,
    title: input.title.trim(),
    description: input.description?.trim() || null,
    scheduled_date: input.scheduledDate,
    cost: input.cost ?? null,
    created_by: requester.id,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/training");
  return { ok: true };
}

export async function setTrainingStatus(
  trainingId: string,
  status: TrainingStatus,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, STAFF_ROLES);

  const supabase = await createClient();
  const { error } = await supabase.from("trainings").update({ status }).eq("id", trainingId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/training");
  revalidatePath(`/admin/training/${trainingId}`);
  revalidatePath("/me/training");
  return { ok: true };
}

// -------------------------------------------------------------------
// Attendance (FR-TRN-02/03) — the attendee list is HR-managed; there is
// no employee self-enrollment flow in this phase.
// -------------------------------------------------------------------

/**
 * Adds one or more employees to a session's attendee list, each starting
 * out with attended = false. Idempotent, same "upsert + ignoreDuplicates"
 * approach openReviewCycle() (lib/performance/actions.ts) uses against
 * the same kind of (parent, profile) unique constraint — re-adding
 * someone already on the list is a no-op rather than an error, so a
 * partially-selected batch can safely be retried.
 */
export async function addTrainingAttendees(
  trainingId: string,
  profileIds: string[],
): Promise<ActionResult<{ added: number }>> {
  const requester = await requireProfile();
  requireRole(requester, STAFF_ROLES);

  if (profileIds.length === 0) {
    return { ok: false, error: "Choose at least one employee to add." };
  }

  const supabase = await createClient();
  const { data: inserted, error } = await supabase
    .from("training_attendance")
    .upsert(
      profileIds.map((profileId) => ({
        organization_id: requester.organization_id,
        training_id: trainingId,
        profile_id: profileId,
      })),
      { onConflict: "training_id,profile_id", ignoreDuplicates: true },
    )
    .select("id");

  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/training/${trainingId}`);
  return { ok: true, data: { added: inserted?.length ?? 0 } };
}

/**
 * Removes an attendee added by mistake. Refuses once a certificate is
 * attached — same "no downstream record" boundary the delete RLS policy
 * itself allows for, but enforced here rather than in SQL so the error
 * message can point the admin at the actual fix (remove the certificate
 * first) instead of a bare RLS/constraint failure.
 */
export async function removeTrainingAttendee(
  attendanceId: string,
  trainingId: string,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, STAFF_ROLES);

  const supabase = await createClient();
  const { data: attendance } = await supabase
    .from("training_attendance")
    .select("id, certificate_file_path")
    .eq("id", attendanceId)
    .single();

  if (attendance?.certificate_file_path) {
    return {
      ok: false,
      error: "Remove this attendee's certificate before removing them from the session.",
    };
  }

  const { error } = await supabase.from("training_attendance").delete().eq("id", attendanceId);

  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/training/${trainingId}`);
  return { ok: true };
}

/** Marks (or un-marks) attendance directly — independent of the certificate step. */
export async function markAttendance(
  attendanceId: string,
  trainingId: string,
  attended: boolean,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, STAFF_ROLES);

  const supabase = await createClient();
  const { error } = await supabase
    .from("training_attendance")
    .update({ attended, marked_by: requester.id, marked_at: new Date().toISOString() })
    .eq("id", attendanceId);

  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/training/${trainingId}`);
  revalidatePath("/me/training");
  return { ok: true };
}

// -------------------------------------------------------------------
// Certificates (FR-TRN-05) — reuse the employee-documents Storage
// bucket/RLS pattern from Phase 9 (document_type = 'training_certificate'),
// per the Extension Guide, rather than a separate file-storage path. The
// file itself uploads client-side straight to that bucket (same split
// as EmployeeDocumentsManager / recordEmployeeDocument, Phase 9); these
// actions only ever record or remove the resulting path.
// -------------------------------------------------------------------

/**
 * Records a certificate against one attendee: an employee_documents row
 * (so it also surfaces on the general /me/documents and
 * /admin/employees/[id] document views, same as every other document
 * type) plus the direct pointer on training_attendance this session's
 * own views read from. Recording a certificate implies attendance, so
 * this also flips attended = true — HR can still uncheck it afterward
 * via markAttendance() if that assumption doesn't hold for a given row.
 */
export async function recordTrainingCertificate(input: {
  attendanceId: string;
  trainingId: string;
  employeeId: string;
  filePath: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, STAFF_ROLES);

  const supabase = await createClient();

  const { error: docError } = await supabase.from("employee_documents").insert({
    organization_id: requester.organization_id,
    profile_id: input.employeeId,
    document_type: "training_certificate",
    file_path: input.filePath,
    uploaded_by: requester.id,
    expiry_date: null,
  });
  if (docError) return { ok: false, error: docError.message };

  const { error } = await supabase
    .from("training_attendance")
    .update({
      certificate_file_path: input.filePath,
      attended: true,
      marked_by: requester.id,
      marked_at: new Date().toISOString(),
    })
    .eq("id", input.attendanceId);

  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/training/${input.trainingId}`);
  revalidatePath("/admin/documents");
  revalidatePath("/me/training");
  revalidatePath("/me/documents");
  return { ok: true };
}

/** Removes a mistakenly-attached certificate — both the storage object and its employee_documents row. */
export async function deleteTrainingCertificate(
  attendanceId: string,
  trainingId: string,
  filePath: string,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, STAFF_ROLES);

  const supabase = await createClient();

  const { error: storageError } = await supabase.storage
    .from("employee-documents")
    .remove([filePath]);
  if (storageError) return { ok: false, error: storageError.message };

  const { error: docError } = await supabase
    .from("employee_documents")
    .delete()
    .eq("file_path", filePath);
  if (docError) return { ok: false, error: docError.message };

  const { error } = await supabase
    .from("training_attendance")
    .update({ certificate_file_path: null })
    .eq("id", attendanceId);

  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/training/${trainingId}`);
  revalidatePath("/admin/documents");
  revalidatePath("/me/training");
  revalidatePath("/me/documents");
  return { ok: true };
}
