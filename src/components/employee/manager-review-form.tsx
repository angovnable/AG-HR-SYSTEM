"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveManagerReview } from "@/lib/performance/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/input";

type Kpi = { id: string; name: string; description: string | null };
type ExistingScore = { kpi_id: string; score: number | null; comment: string | null };

export function ManagerReviewForm({
  reviewId,
  employeeName,
  kpis,
  existingScores,
  initialComments,
  initialOverallScore,
  readOnly,
}: {
  reviewId: string;
  employeeName: string;
  kpis: Kpi[];
  existingScores: ExistingScore[];
  initialComments: string | null;
  initialOverallScore: number | null;
  readOnly: boolean;
}) {
  const router = useRouter();
  const scoreMap = new Map(existingScores.map((s) => [s.kpi_id, s]));

  const [scores, setScores] = useState<Record<string, { score: string; comment: string }>>(
    Object.fromEntries(
      kpis.map((k) => [
        k.id,
        {
          score: scoreMap.get(k.id)?.score?.toString() ?? "",
          comment: scoreMap.get(k.id)?.comment ?? "",
        },
      ]),
    ),
  );
  const [comments, setComments] = useState(initialComments ?? "");
  const [overallScore, setOverallScore] = useState(initialOverallScore?.toString() ?? "");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<"draft" | "submit" | null>(null);

  async function handleSave(submit: boolean) {
    setError(null);
    setLoading(submit ? "submit" : "draft");
    const result = await saveManagerReview({
      reviewId,
      scores: kpis.map((k) => ({
        kpiId: k.id,
        score: scores[k.id]?.score ? Number(scores[k.id].score) : null,
        comment: scores[k.id]?.comment,
      })),
      comments,
      overallScore: overallScore ? Number(overallScore) : null,
      submit,
    });
    setLoading(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  return (
    <Card className="space-y-4">
      <div>
        <p className="text-sm font-semibold">{employeeName}</p>
        <p className="text-xs text-muted">
          {readOnly ? "Review submitted — read only." : "Score each KPI, then submit."}
        </p>
      </div>
      {error && <p className="text-sm text-status-red">{error}</p>}
      {kpis.length === 0 && (
        <p className="text-sm text-muted">No KPIs have been defined for this employee yet.</p>
      )}
      {kpis.map((kpi) => (
        <div key={kpi.id} className="space-y-1.5 border-b border-border pb-3 last:border-0 last:pb-0">
          <Label>{kpi.name}</Label>
          {kpi.description && <p className="text-xs text-muted">{kpi.description}</p>}
          <div className="flex gap-2">
            <input
              type="number"
              step="0.1"
              placeholder="Score"
              disabled={readOnly}
              value={scores[kpi.id]?.score ?? ""}
              onChange={(e) =>
                setScores((prev) => ({
                  ...prev,
                  [kpi.id]: { ...prev[kpi.id], score: e.target.value },
                }))
              }
              className="h-10 w-24 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary disabled:opacity-60"
            />
            <input
              type="text"
              placeholder="Comment (optional)"
              disabled={readOnly}
              value={scores[kpi.id]?.comment ?? ""}
              onChange={(e) =>
                setScores((prev) => ({
                  ...prev,
                  [kpi.id]: { ...prev[kpi.id], comment: e.target.value },
                }))
              }
              className="h-10 flex-1 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary disabled:opacity-60"
            />
          </div>
        </div>
      ))}

      <div>
        <Label htmlFor="overallScore">Overall score</Label>
        <input
          id="overallScore"
          type="number"
          step="0.1"
          disabled={readOnly}
          value={overallScore}
          onChange={(e) => setOverallScore(e.target.value)}
          className="h-10 w-24 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary disabled:opacity-60"
        />
      </div>

      <div>
        <Label htmlFor="managerComments">Overall comments</Label>
        <textarea
          id="managerComments"
          disabled={readOnly}
          value={comments}
          onChange={(e) => setComments(e.target.value)}
          rows={3}
          className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary disabled:opacity-60"
        />
      </div>

      {!readOnly && (
        <div className="flex gap-2">
          <Button
            variant="secondary"
            loading={loading === "draft"}
            onClick={() => handleSave(false)}
          >
            Save draft
          </Button>
          <Button loading={loading === "submit"} onClick={() => handleSave(true)}>
            Submit
          </Button>
        </div>
      )}
    </Card>
  );
}
