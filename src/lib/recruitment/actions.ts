"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { createEmployee } from "@/lib/auth/actions";
import { updateEmployeeOrgInfo } from "@/lib/org-structure/actions";
import type { ApplicationStatus, EmploymentType, JobPostingStatus } from "@/lib/types/enums";

type ActionResult<T = undefined> = T extends undefined
  ? { ok: true } | { ok: false; error: string }
  : { ok: true; data: T } | { ok: false; error: string };

// -------------------------------------------------------------------
// Job postings (FR-REC-01) — internal record, no public listing.
// -------------------------------------------------------------------

export async function createJobPosting(input: {
  title: string;
  departmentId: string | null;
  positionId: string | null;
  description?: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!input.title.trim()) {
    return { ok: false, error: "Enter a job title." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("job_postings").insert({
    organization_id: requester.organization_id,
    title: input.title.trim(),
    department_id: input.departmentId,
    position_id: input.positionId,
    description: input.description?.trim() || null,
    created_by: requester.id,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/recruitment");
  return { ok: true };
}

export async function setJobPostingStatus(
  jobPostingId: string,
  status: JobPostingStatus,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("job_postings")
    .update({ status })
    .eq("id", jobPostingId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/recruitment");
  revalidatePath(`/admin/recruitment/${jobPostingId}`);
  return { ok: true };
}

// -------------------------------------------------------------------
// Applications (FR-REC-02/03) — HR manually enters candidates against a
// posting; no unauthenticated intake endpoint (confirmed scope).
// -------------------------------------------------------------------

export async function createApplication(input: {
  jobPostingId: string;
  candidateName: string;
  email: string;
  phone?: string;
  resumeFilePath?: string | null;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!input.candidateName.trim() || !input.email.trim()) {
    return { ok: false, error: "Candidate name and email are required." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("applications").insert({
    organization_id: requester.organization_id,
    job_posting_id: input.jobPostingId,
    candidate_name: input.candidateName.trim(),
    email: input.email.trim(),
    phone: input.phone?.trim() || null,
    resume_file_path: input.resumeFilePath || null,
    created_by: requester.id,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/recruitment/${input.jobPostingId}`);
  return { ok: true };
}

/**
 * Moves an application through the pipeline (FR-REC-03). Deliberately
 * excludes 'hired' — that transition has side effects (a real employee
 * account, an onboarding checklist) and goes through hireCandidate()
 * below instead, never through this generic status setter.
 */
export async function updateApplicationStatus(
  applicationId: string,
  jobPostingId: string,
  status: Exclude<ApplicationStatus, "hired">,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("applications")
    .update({ status })
    .eq("id", applicationId);

  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/recruitment/${jobPostingId}`);
  return { ok: true };
}

/**
 * Records a resume path after the file itself has already been uploaded
 * client-side straight to the recruitment-documents bucket — same split
 * as recordEmployeeDocument()/EmployeeDocumentsManager (Phase 9). Applied
 * as a follow-up to createApplication() rather than at creation time,
 * since the application row (and therefore its id, which the storage
 * path is keyed on) doesn't exist until that insert succeeds.
 */
export async function attachApplicationResume(
  applicationId: string,
  jobPostingId: string,
  filePath: string,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("applications")
    .update({ resume_file_path: filePath })
    .eq("id", applicationId);

  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/recruitment/${jobPostingId}`);
  return { ok: true };
}

/** Resolves a stored resume path to a short-lived signed URL — same pattern as getEmployeeDocumentUrl. */
export async function getApplicationResumeUrl(
  filePath: string,
): Promise<ActionResult<{ url: string }>> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from("recruitment-documents")
    .createSignedUrl(filePath, 60 * 5);

  if (error || !data) return { ok: false, error: error?.message ?? "Could not load the resume." };
  return { ok: true, data: { url: data.signedUrl } };
}

// -------------------------------------------------------------------
// Interviews (FR-REC-04/05)
// -------------------------------------------------------------------

export async function scheduleInterview(input: {
  applicationId: string;
  jobPostingId: string;
  scheduledAt: string; // ISO datetime
  interviewerId: string | null;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase.from("interviews").insert({
    organization_id: requester.organization_id,
    application_id: input.applicationId,
    scheduled_at: input.scheduledAt,
    interviewer_id: input.interviewerId,
  });

  if (error) return { ok: false, error: error.message };

  // Scheduling an interview implies the candidate has moved into that
  // stage — advance the application unless it's already further along
  // (offered/hired/rejected), same "don't move it backwards" guard a
  // manual status change would need anyway.
  await supabase
    .from("applications")
    .update({ status: "interviewing" })
    .eq("id", input.applicationId)
    .in("status", ["applied", "shortlisted"]);

  revalidatePath(`/admin/recruitment/${input.jobPostingId}`);
  return { ok: true };
}

export async function recordInterviewOutcome(
  interviewId: string,
  jobPostingId: string,
  input: { score: number | null; notes?: string },
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("interviews")
    .update({ score: input.score, notes: input.notes?.trim() || null })
    .eq("id", interviewId);

  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/recruitment/${jobPostingId}`);
  return { ok: true };
}

export async function deleteInterview(
  interviewId: string,
  jobPostingId: string,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase.from("interviews").delete().eq("id", interviewId);

  if (error) return { ok: false, error: error.message };
  revalidatePath(`/admin/recruitment/${jobPostingId}`);
  return { ok: true };
}

// -------------------------------------------------------------------
// Hiring (FR-REC-06/07) — converts an application into a real employee
// account via Phase 1's createEmployee() and Phase 8's
// updateEmployeeOrgInfo(), then auto-assigns the org's onboarding
// checklist (Phase 12b). One transaction-shaped flow, but implemented as
// sequential steps against the regular server client (same as every
// other multi-table action in this codebase — there is no cross-request
// transaction primitive available here), so a failure partway through is
// surfaced rather than silently rolled back; see the inline notes below
// for what that means at each step.
// -------------------------------------------------------------------

export async function hireCandidate(input: {
  applicationId: string;
  username: string;
  workLocationId?: string | null;
  baseSalary?: number | null;
  employmentType: EmploymentType;
  contractStartDate?: string | null;
  contractEndDate?: string | null;
}): Promise<
  | { ok: true; temporaryPassword: string; tasksAssigned: number }
  | { ok: false; error: string }
> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: application, error: applicationError } = await supabase
    .from("applications")
    .select("id, candidate_name, email, status, job_posting_id")
    .eq("id", input.applicationId)
    .single();

  if (applicationError || !application) {
    return { ok: false, error: "Application not found." };
  }
  if (application.status === "hired") {
    return { ok: false, error: "This candidate has already been hired." };
  }

  const { data: jobPosting, error: jobPostingError } = await supabase
    .from("job_postings")
    .select("id, title, department_id, position_id")
    .eq("id", application.job_posting_id)
    .single();

  if (jobPostingError || !jobPosting) {
    return { ok: false, error: "The job posting for this application could not be found." };
  }

  const createResult = await createEmployee({
    fullName: application.candidate_name,
    username: input.username,
    email: application.email,
    jobTitle: jobPosting.title,
    role: "employee",
    workLocationId: input.workLocationId ?? null,
    baseSalary: input.baseSalary ?? null,
  });

  if (!createResult.ok) return { ok: false, error: createResult.error };

  // createEmployee() doesn't return the new profile id directly (Phase 1
  // predates Phase 8's org-structure columns), so resolve it by the
  // email/org pair we just inserted with — unique per organization
  // (profiles.email uniqueness is enforced at the auth-account level).
  const { data: newProfile } = await supabase
    .from("profiles")
    .select("id")
    .eq("organization_id", requester.organization_id)
    .eq("email", application.email)
    .single();

  if (!newProfile) {
    // The auth account and profile row were created (createResult.ok),
    // just not resolvable back here — surface this distinctly so an
    // admin knows to check /admin/employees rather than retry the hire
    // and create a duplicate account.
    return {
      ok: false,
      error:
        "The employee account was created, but could not be linked back to this application automatically. Check Employees, then link and onboard them manually.",
    };
  }

  const orgInfoResult = await updateEmployeeOrgInfo(newProfile.id, {
    departmentId: jobPosting.department_id,
    positionId: jobPosting.position_id,
    reportingManagerId: null,
    employmentType: input.employmentType,
    contractStartDate: input.contractStartDate || null,
    contractEndDate: input.contractEndDate || null,
  });
  if (!orgInfoResult.ok) return { ok: false, error: orgInfoResult.error };

  const { error: hireError } = await supabase
    .from("applications")
    .update({ status: "hired", hired_profile_id: newProfile.id })
    .eq("id", application.id);
  if (hireError) return { ok: false, error: hireError.message };

  // FR-REC-09 — snapshot the org's active onboarding template onto the
  // new hire. Empty template is not an error (an org that hasn't set
  // one up yet can still hire); just assigns zero tasks.
  const { data: template } = await supabase
    .from("onboarding_checklists")
    .select("id, task_name")
    .eq("organization_id", requester.organization_id)
    .eq("status", "active")
    .order("sort_order");

  let tasksAssigned = 0;
  if (template && template.length > 0) {
    const { data: insertedTasks, error: tasksError } = await supabase
      .from("onboarding_tasks")
      .insert(
        template.map((item) => ({
          organization_id: requester.organization_id,
          profile_id: newProfile.id,
          checklist_item_id: item.id,
          task_name: item.task_name,
        })),
      )
      .select("id");
    if (tasksError) return { ok: false, error: tasksError.message };
    tasksAssigned = insertedTasks?.length ?? template.length;
  }

  revalidatePath(`/admin/recruitment/${jobPosting.id}`);
  revalidatePath("/admin/recruitment");
  revalidatePath("/admin/employees");
  revalidatePath("/admin/onboarding");
  return { ok: true, temporaryPassword: createResult.temporaryPassword, tasksAssigned };
}
