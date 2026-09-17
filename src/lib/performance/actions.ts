"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import type { KpiTargetType, ReviewCycle, RowStatus } from "@/lib/types/enums";

type ActionResult = { ok: true } | { ok: false; error: string };

// -------------------------------------------------------------------
// KPI definitions (FR-PERF-01) — admin only.
// -------------------------------------------------------------------

export async function createKpiDefinition(input: {
  name: string;
  description?: string;
  departmentId: string | null; // null = org-wide
  targetType: KpiTargetType;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!input.name.trim()) {
    return { ok: false, error: "Enter a KPI name." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("kpi_definitions").insert({
    organization_id: requester.organization_id,
    department_id: input.departmentId,
    name: input.name.trim(),
    description: input.description?.trim() || null,
    target_type: input.targetType,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/performance");
  return { ok: true };
}

export async function setKpiDefinitionStatus(
  kpiId: string,
  status: RowStatus,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("kpi_definitions")
    .update({ status })
    .eq("id", kpiId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/performance");
  return { ok: true };
}

/** FR-PERF-02 — the suggested cycle length shown when an admin opens a new cycle. */
export async function updateReviewCycleSetting(cycle: ReviewCycle): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("organization_settings")
    .update({ performance_review_cycle: cycle })
    .eq("organization_id", requester.organization_id);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/performance");
  return { ok: true };
}

/**
 * FR-PERF-03 — admin opens a review cycle for a period: creates a
 * review_type='self' row for every active employee, and a
 * review_type='manager' row for every active employee that currently
 * has a reporting_manager_id (Phase 8). An employee with no manager
 * assigned yet is skipped for the manager row — nothing to create it
 * against — but still gets their self-assessment row.
 *
 * Uses the regular server client, not the admin/service-role client:
 * RLS's performance_reviews_insert policy already permits org_staff to
 * insert any row for their own organization, so there's no need to
 * bypass RLS here the way run_day_close() has to (that one spans every
 * organization on the platform; this one is a single admin action
 * scoped to the caller's own org).
 *
 * Idempotent: re-running for the same period is safe. The unique
 * constraint on (organization_id, profile_id, review_type, period_start,
 * period_end) means a duplicate insert is simply skipped via
 * ignoreDuplicates, so opening a cycle twice (or opening it, then later
 * adding a newly-hired employee and re-running to pick them up) never
 * clobbers reviews already in progress.
 */
export async function openReviewCycle(input: {
  periodStart: string; // "YYYY-MM-DD"
  periodEnd: string;
}): Promise<ActionResult & { created?: number }> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (input.periodEnd < input.periodStart) {
    return { ok: false, error: "Period end must be on or after period start." };
  }

  const supabase = await createClient();

  const { data: employees, error: employeesError } = await supabase
    .from("profiles")
    .select("id, reporting_manager_id")
    .eq("organization_id", requester.organization_id)
    .eq("role", "employee")
    .eq("status", "active");

  if (employeesError) return { ok: false, error: employeesError.message };
  if (!employees || employees.length === 0) {
    return { ok: false, error: "No active employees to open a cycle for." };
  }

  const rows = employees.flatMap((employee) => {
    const base = {
      organization_id: requester.organization_id,
      period_start: input.periodStart,
      period_end: input.periodEnd,
      status: "draft" as const,
    };
    const selfRow = {
      ...base,
      profile_id: employee.id,
      reviewer_id: null,
      review_type: "self" as const,
    };
    if (!employee.reporting_manager_id) return [selfRow];
    const managerRow = {
      ...base,
      profile_id: employee.id,
      reviewer_id: employee.reporting_manager_id,
      review_type: "manager" as const,
    };
    return [selfRow, managerRow];
  });

  const { data: inserted, error } = await supabase
    .from("performance_reviews")
    .upsert(rows, {
      onConflict: "organization_id,profile_id,review_type,period_start,period_end",
      ignoreDuplicates: true,
    })
    .select("id");

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/performance");
  revalidatePath("/admin/reports");
  return { ok: true, created: inserted?.length ?? 0 };
}

// -------------------------------------------------------------------
// Scoring — shared shape for both the self-assessment and manager-review
// forms; which review_id is passed in determines (via RLS) whether the
// caller is allowed to touch it at all.
// -------------------------------------------------------------------

type ScoreInput = { kpiId: string; score: number | null; comment?: string };

async function saveScores(
  reviewId: string,
  organizationId: string,
  scores: ScoreInput[],
) {
  if (scores.length === 0) return null;
  const supabase = await createClient();
  const { error } = await supabase.from("performance_review_scores").upsert(
    scores.map((s) => ({
      organization_id: organizationId,
      review_id: reviewId,
      kpi_id: s.kpiId,
      score: s.score,
      comment: s.comment?.trim() || null,
    })),
    { onConflict: "review_id,kpi_id" },
  );
  return error;
}

/** FR-PERF-04 — employee fills in (and optionally submits) their own self-assessment. */
export async function saveSelfAssessment(input: {
  reviewId: string;
  scores: ScoreInput[];
  comments?: string;
  submit: boolean;
}): Promise<ActionResult> {
  const requester = await requireProfile();

  const scoreError = await saveScores(input.reviewId, requester.organization_id, input.scores);
  if (scoreError) return { ok: false, error: scoreError.message };

  const supabase = await createClient();
  const { error } = await supabase
    .from("performance_reviews")
    .update({
      comments: input.comments?.trim() || null,
      status: input.submit ? "submitted" : "draft",
    })
    .eq("id", input.reviewId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/me/performance");
  return { ok: true };
}

/** FR-PERF-04/05 — manager scores a direct report and optionally submits. */
export async function saveManagerReview(input: {
  reviewId: string;
  scores: ScoreInput[];
  comments?: string;
  overallScore: number | null;
  submit: boolean;
}): Promise<ActionResult> {
  const requester = await requireProfile();

  const scoreError = await saveScores(input.reviewId, requester.organization_id, input.scores);
  if (scoreError) return { ok: false, error: scoreError.message };

  const supabase = await createClient();
  const { error } = await supabase
    .from("performance_reviews")
    .update({
      comments: input.comments?.trim() || null,
      overall_score: input.overallScore,
      status: input.submit ? "submitted" : "draft",
    })
    .eq("id", input.reviewId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/me/team");
  return { ok: true };
}

/** FR-PERF-06 — employee acknowledges a submitted manager review. */
export async function acknowledgeReview(reviewId: string): Promise<ActionResult> {
  await requireProfile();
  const supabase = await createClient();
  const { error } = await supabase
    .from("performance_reviews")
    .update({ status: "acknowledged" })
    .eq("id", reviewId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/me/performance");
  return { ok: true };
}
