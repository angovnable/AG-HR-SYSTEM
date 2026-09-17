import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { ManagerReviewForm } from "@/components/employee/manager-review-form";
import type { ReviewStatus } from "@/lib/types/enums";

/**
 * A manager scoring one of their direct reports (FR-PERF-04/05). RLS
 * (performance_reviews_select) only returns this row at all if the
 * caller is is_direct_manager() of the employee (via reviewer_id =
 * auth.uid()) or is org staff — a manager trying to open a report they
 * don't own gets a 404 here, the same "row simply isn't there" shape
 * every other cross-tenant/cross-scope guard in this app uses.
 */
export default async function ManagerReviewPage({
  params,
}: {
  params: Promise<{ reviewId: string }>;
}) {
  await requireProfile();
  const { reviewId } = await params;
  const supabase = await createClient();

  const { data: review } = await supabase
    .from("performance_reviews")
    .select("id, profile_id, status, comments, overall_score")
    .eq("id", reviewId)
    .eq("review_type", "manager")
    .maybeSingle<{
      id: string;
      profile_id: string;
      status: ReviewStatus;
      comments: string | null;
      overall_score: number | null;
    }>();

  if (!review) notFound();

  const { data: employee } = await supabase
    .from("profiles")
    .select("full_name, department_id")
    .eq("id", review.profile_id)
    .single();

  // Org-wide KPIs plus ones scoped to this employee's department.
  const [{ data: scopedKpis }, { data: scores }] = await Promise.all([
    supabase
      .from("kpi_definitions")
      .select("id, name, description")
      .eq("status", "active")
      .or(
        `department_id.is.null,department_id.eq.${employee?.department_id ?? "00000000-0000-0000-0000-000000000000"}`,
      ),
    supabase
      .from("performance_review_scores")
      .select("kpi_id, score, comment")
      .eq("review_id", review.id),
  ]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Score review</h1>
      </div>
      <ManagerReviewForm
        reviewId={review.id}
        employeeName={employee?.full_name ?? "Employee"}
        kpis={scopedKpis ?? []}
        existingScores={scores ?? []}
        initialComments={review.comments}
        initialOverallScore={review.overall_score}
        readOnly={review.status !== "draft"}
      />
    </div>
  );
}
