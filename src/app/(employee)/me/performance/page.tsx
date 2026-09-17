import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { SelfAssessmentForm } from "@/components/employee/self-assessment-form";
import type { ReviewStatus, ReviewType } from "@/lib/types/enums";

const STATUS_LABEL: Record<ReviewStatus, string> = {
  draft: "In progress",
  submitted: "Submitted",
  acknowledged: "Acknowledged",
};

type ReviewRow = {
  id: string;
  profile_id: string;
  reviewer_id: string | null;
  review_type: ReviewType;
  period_start: string;
  period_end: string;
  status: ReviewStatus;
};

export default async function EmployeePerformancePage() {
  const profile = await requireProfile();
  const supabase = await createClient();

  const [{ data: selfReviews }, { data: managerReviews }, { data: directReports }] =
    await Promise.all([
      supabase
        .from("performance_reviews")
        .select("id, profile_id, reviewer_id, review_type, period_start, period_end, status")
        .eq("profile_id", profile.id)
        .eq("review_type", "self")
        .order("period_start", { ascending: false })
        .returns<ReviewRow[]>(),
      supabase
        .from("performance_reviews")
        .select("id, profile_id, reviewer_id, review_type, period_start, period_end, status")
        .eq("profile_id", profile.id)
        .eq("review_type", "manager")
        .order("period_start", { ascending: false })
        .returns<ReviewRow[]>(),
      // RLS lets any employee read a direct report's profile row (Phase 8) —
      // if this returns rows, the current user is a manager.
      supabase
        .from("profiles")
        .select("id, full_name")
        .eq("reporting_manager_id", profile.id)
        .eq("status", "active")
        .order("full_name"),
    ]);

  const current = selfReviews?.[0] ?? null;
  const currentManagerReview =
    (managerReviews ?? []).find(
      (r) => r.period_start === current?.period_start && r.period_end === current?.period_end,
    ) ?? null;

  const [{ data: kpis }, { data: currentScores }] = current
    ? await Promise.all([
        supabase
          .from("kpi_definitions")
          .select("id, name, description")
          .eq("status", "active")
          .or(`department_id.is.null,department_id.eq.${profile.department_id ?? "00000000-0000-0000-0000-000000000000"}`),
        supabase
          .from("performance_review_scores")
          .select("kpi_id, score, comment")
          .eq("review_id", current.id),
      ])
    : [{ data: null }, { data: null }];

  // For a manager, resolve each direct report's latest open (or most
  // recent) manager review so "Team" links straight to something fillable.
  const { data: reportReviews } = directReports?.length
    ? await supabase
        .from("performance_reviews")
        .select("id, profile_id, period_start, period_end, status")
        .eq("reviewer_id", profile.id)
        .eq("review_type", "manager")
        .order("period_start", { ascending: false })
        .returns<
          { id: string; profile_id: string; period_start: string; period_end: string; status: ReviewStatus }[]
        >()
    : { data: [] as { id: string; profile_id: string; period_start: string; period_end: string; status: ReviewStatus }[] };

  const latestReviewByReport = new Map<
    string,
    { id: string; profile_id: string; period_start: string; period_end: string; status: ReviewStatus }
  >();
  for (const r of reportReviews ?? []) {
    if (!latestReviewByReport.has(r.profile_id)) latestReviewByReport.set(r.profile_id, r);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Performance</h1>
        <p className="text-sm text-muted">Your self-assessments and reviews.</p>
      </div>

      <div>
        <h2 className="mb-2 text-sm font-semibold text-muted">Current self-assessment</h2>
        {current ? (
          <div className="space-y-3">
            <p className="text-xs text-muted">
              Period {current.period_start} to {current.period_end} —{" "}
              {STATUS_LABEL[current.status]}
            </p>
            <SelfAssessmentForm
              reviewId={current.id}
              kpis={kpis ?? []}
              existingScores={currentScores ?? []}
              initialComments={null}
              readOnly={current.status !== "draft"}
            />
            {currentManagerReview && (
              <Card className="space-y-1">
                <p className="text-sm font-medium">Manager review</p>
                <p className="text-xs text-muted">
                  {currentManagerReview.status === "draft"
                    ? "Your manager hasn't submitted this yet."
                    : `${STATUS_LABEL[currentManagerReview.status]} — `}
                  {currentManagerReview.status !== "draft" && (
                    <Link
                      href={`/me/performance/${currentManagerReview.id}`}
                      className="underline underline-offset-2"
                    >
                      View
                    </Link>
                  )}
                </p>
              </Card>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted">No open review cycle right now.</p>
        )}
      </div>

      {(selfReviews?.length ?? 0) > 1 && (
        <div>
          <h2 className="mb-2 text-sm font-semibold text-muted">Past reviews</h2>
          <Card className="divide-y divide-border">
            {selfReviews!.slice(1).map((r) => (
              <div key={r.id} className="flex items-center justify-between py-2.5 first:pt-0">
                <span className="text-sm">
                  {r.period_start} to {r.period_end}
                </span>
                <span className="text-sm text-muted">{STATUS_LABEL[r.status]}</span>
              </div>
            ))}
          </Card>
        </div>
      )}

      {(directReports?.length ?? 0) > 0 && (
        <div>
          <h2 className="mb-2 text-sm font-semibold text-muted">Your team</h2>
          <Card className="divide-y divide-border">
            {directReports!.map((report) => {
              const review = latestReviewByReport.get(report.id);
              return (
                <div key={report.id} className="flex items-center justify-between py-2.5 first:pt-0">
                  <div>
                    <p className="text-sm font-medium">{report.full_name}</p>
                    <p className="text-xs text-muted">
                      {review
                        ? `${review.period_start} to ${review.period_end} — ${STATUS_LABEL[review.status]}`
                        : "No review cycle open"}
                    </p>
                  </div>
                  {review && (
                    <Link
                      href={`/me/performance/review/${review.id}`}
                      className="text-xs font-medium text-primary underline underline-offset-2"
                    >
                      {review.status === "draft" ? "Score" : "View"}
                    </Link>
                  )}
                </div>
              );
            })}
          </Card>
        </div>
      )}
    </div>
  );
}
