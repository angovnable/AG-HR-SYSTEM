import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { AcknowledgeButton } from "@/components/employee/acknowledge-button";
import { Card } from "@/components/ui/card";
import type { ReviewStatus } from "@/lib/types/enums";

const STATUS_LABEL: Record<ReviewStatus, string> = {
  draft: "In progress",
  submitted: "Submitted",
  acknowledged: "Acknowledged",
};

/**
 * Read-only view of a submitted/acknowledged manager review (FR-PERF-05/06).
 * RLS (performance_reviews_select) already hides this row entirely while
 * it's still a draft, so reaching this page with a real row means it's
 * safe to show — no extra status check needed to decide what to render.
 */
export default async function ReviewDetailPage({
  params,
}: {
  params: Promise<{ reviewId: string }>;
}) {
  await requireProfile();
  const { reviewId } = await params;
  const supabase = await createClient();

  const { data: review } = await supabase
    .from("performance_reviews")
    .select("id, period_start, period_end, status, comments, overall_score")
    .eq("id", reviewId)
    .maybeSingle<{
      id: string;
      period_start: string;
      period_end: string;
      status: ReviewStatus;
      comments: string | null;
      overall_score: number | null;
    }>();

  if (!review) notFound();

  const [{ data: scores }, { data: kpis }] = await Promise.all([
    supabase
      .from("performance_review_scores")
      .select("kpi_id, score, comment")
      .eq("review_id", review.id),
    supabase.from("kpi_definitions").select("id, name"),
  ]);

  const kpiName = new Map((kpis ?? []).map((k) => [k.id, k.name]));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">Manager review</h1>
        <p className="text-sm text-muted">
          Period {review.period_start} to {review.period_end} — {STATUS_LABEL[review.status]}
        </p>
      </div>

      <Card className="space-y-3 divide-y divide-border">
        {(scores ?? []).map((s) => (
          <div key={s.kpi_id} className="pt-3 first:pt-0">
            <p className="text-sm font-medium">{kpiName.get(s.kpi_id) ?? "Unknown KPI"}</p>
            <p className="text-sm text-muted">Score: {s.score ?? "—"}</p>
            {s.comment && <p className="text-xs text-muted">{s.comment}</p>}
          </div>
        ))}
        {(scores ?? []).length === 0 && <p className="text-sm text-muted">No scores recorded.</p>}
      </Card>

      <Card className="space-y-1">
        <p className="text-sm font-medium">Overall score: {review.overall_score ?? "—"}</p>
        {review.comments && <p className="text-sm text-muted">{review.comments}</p>}
      </Card>

      {review.status === "submitted" && <AcknowledgeButton reviewId={review.id} />}
    </div>
  );
}
