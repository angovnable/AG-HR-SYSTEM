import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import type { ReviewStatus, ReviewType } from "@/lib/types/enums";

const STATUS_LABEL: Record<ReviewStatus, string> = {
  draft: "In progress",
  submitted: "Submitted",
  acknowledged: "Acknowledged",
};

/**
 * FR-PERF-08 — extends the Reports module (Phase 6) rather than building
 * a separate reporting surface, per the Extension Guide. Shows the two
 * things the guide's exit criteria names: a department/org KPI summary
 * (from submitted-or-later manager scores — a draft manager score isn't
 * a finalized assessment yet) and who hasn't submitted for the most
 * recently opened cycle.
 */
export default async function PerformanceReportPage() {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();

  const { data: latestPeriod } = await supabase
    .from("performance_reviews")
    .select("period_start, period_end")
    .order("period_end", { ascending: false })
    .limit(1)
    .maybeSingle<{ period_start: string; period_end: string }>();

  if (!latestPeriod) {
    return (
      <div className="space-y-6">
        <BackLink />
        <div>
          <h1 className="text-2xl font-semibold">Performance</h1>
          <p className="text-sm text-muted">
            No review cycle has been opened yet — open one from{" "}
            <Link href="/admin/performance" className="underline underline-offset-2">
              Performance
            </Link>
            .
          </p>
        </div>
      </div>
    );
  }

  const { period_start, period_end } = latestPeriod;

  const [{ data: employees }, { data: reviews }, { data: kpis }] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, department_id")
      .eq("organization_id", profile.organization_id)
      .eq("role", "employee")
      .eq("status", "active")
      .order("full_name"),
    supabase
      .from("performance_reviews")
      .select("id, profile_id, review_type, status")
      .eq("period_start", period_start)
      .eq("period_end", period_end)
      .returns<{ id: string; profile_id: string; review_type: ReviewType; status: ReviewStatus }[]>(),
    supabase.from("kpi_definitions").select("id, name, department_id"),
  ]);

  const managerReviewIds = (reviews ?? [])
    .filter((r) => r.review_type === "manager")
    .map((r) => r.id);

  const { data: scores } = managerReviewIds.length
    ? await supabase
        .from("performance_review_scores")
        .select("review_id, kpi_id, score")
        .in("review_id", managerReviewIds)
    : { data: [] as { review_id: string; kpi_id: string; score: number | null }[] };

  const departmentOf = new Map((employees ?? []).map((e) => [e.id, e.department_id]));
  const reviewProfileOf = new Map((reviews ?? []).map((r) => [r.id, r.profile_id]));
  const kpiName = new Map((kpis ?? []).map((k) => [k.id, k.name]));

  // --- KPI summary (org-wide and per department) ---
  type Agg = { total: number; count: number };
  const orgAgg = new Map<string, Agg>();
  const deptAgg = new Map<string, Map<string, Agg>>(); // department label -> kpi -> agg

  for (const s of scores ?? []) {
    if (s.score === null) continue;
    const kpi = kpiName.get(s.kpi_id) ?? "Unknown KPI";
    const bump = (agg: Agg | undefined): Agg => ({
      total: (agg?.total ?? 0) + Number(s.score),
      count: (agg?.count ?? 0) + 1,
    });
    orgAgg.set(kpi, bump(orgAgg.get(kpi)));

    const employeeId = reviewProfileOf.get(s.review_id);
    const deptId = employeeId ? departmentOf.get(employeeId) : null;
    const deptLabel = deptId ? deptId : "unassigned";
    if (!deptAgg.has(deptLabel)) deptAgg.set(deptLabel, new Map());
    const inner = deptAgg.get(deptLabel)!;
    inner.set(kpi, bump(inner.get(kpi)));
  }

  const { data: departmentRows } = await supabase.from("departments").select("id, name");
  const departmentName = new Map((departmentRows ?? []).map((d) => [d.id, d.name]));

  // --- Completion tracking for the latest cycle ---
  const selfStatusOf = new Map<string, ReviewStatus>();
  const managerStatusOf = new Map<string, ReviewStatus>();
  for (const r of reviews ?? []) {
    if (r.review_type === "self") selfStatusOf.set(r.profile_id, r.status);
    else managerStatusOf.set(r.profile_id, r.status);
  }

  const completionRows = (employees ?? []).map((e) => ({
    id: e.id,
    name: e.full_name,
    selfStatus: selfStatusOf.get(e.id) ?? null,
    hasManagerReview: managerStatusOf.has(e.id),
    managerStatus: managerStatusOf.get(e.id) ?? null,
  }));

  const outstanding = completionRows.filter(
    (r) =>
      r.selfStatus !== "submitted" &&
      r.selfStatus !== "acknowledged" &&
      (!r.hasManagerReview || (r.managerStatus !== "submitted" && r.managerStatus !== "acknowledged")),
  );

  return (
    <div className="space-y-6">
      <BackLink />
      <div>
        <h1 className="text-2xl font-semibold">Performance</h1>
        <p className="text-sm text-muted">
          Current cycle: {period_start} to {period_end}
        </p>
      </div>

      <div>
        <h2 className="mb-3 text-lg font-semibold">Review completion</h2>
        <Card className="divide-y divide-border">
          <div className="flex items-center justify-between py-2 text-xs font-medium text-muted">
            <span className="flex-1">Employee</span>
            <span className="w-32 text-right">Self</span>
            <span className="w-32 text-right">Manager</span>
          </div>
          {completionRows.map((r) => (
            <div key={r.id} className="flex items-center justify-between py-2.5">
              <span className="flex-1 text-sm font-medium">{r.name}</span>
              <span className="w-32 text-right text-sm text-muted">
                {r.selfStatus ? STATUS_LABEL[r.selfStatus] : "Not started"}
              </span>
              <span className="w-32 text-right text-sm text-muted">
                {r.hasManagerReview
                  ? STATUS_LABEL[r.managerStatus as ReviewStatus]
                  : "No manager assigned"}
              </span>
            </div>
          ))}
          {completionRows.length === 0 && (
            <p className="py-2 text-sm text-muted">No active employees.</p>
          )}
        </Card>
        <p className="mt-2 text-xs text-muted">
          {outstanding.length} of {completionRows.length} employee
          {completionRows.length === 1 ? "" : "s"} still have an outstanding review this cycle.
        </p>
      </div>

      <div>
        <h2 className="mb-3 text-lg font-semibold">KPI summary — organization</h2>
        <Card className="divide-y divide-border">
          {Array.from(orgAgg.entries()).map(([kpi, agg]) => (
            <div key={kpi} className="flex items-center justify-between py-2.5 first:pt-0">
              <span className="text-sm font-medium">{kpi}</span>
              <span className="text-sm text-muted">
                avg {(agg.total / agg.count).toFixed(2)} ({agg.count} score{agg.count === 1 ? "" : "s"})
              </span>
            </div>
          ))}
          {orgAgg.size === 0 && (
            <p className="text-sm text-muted">
              No submitted manager scores yet for this cycle.
            </p>
          )}
        </Card>
      </div>

      <div>
        <h2 className="mb-3 text-lg font-semibold">KPI summary — by department</h2>
        <div className="space-y-4">
          {Array.from(deptAgg.entries()).map(([deptId, kpiMap]) => (
            <Card key={deptId} className="space-y-2">
              <p className="text-sm font-semibold">
                {deptId === "unassigned" ? "Unassigned" : departmentName.get(deptId) ?? "Unknown"}
              </p>
              <div className="divide-y divide-border">
                {Array.from(kpiMap.entries()).map(([kpi, agg]) => (
                  <div key={kpi} className="flex items-center justify-between py-2 text-sm">
                    <span>{kpi}</span>
                    <span className="text-muted">avg {(agg.total / agg.count).toFixed(2)}</span>
                  </div>
                ))}
              </div>
            </Card>
          ))}
          {deptAgg.size === 0 && (
            <p className="text-sm text-muted">No submitted manager scores yet for this cycle.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function BackLink() {
  return (
    <Link
      href="/admin/reports"
      className="inline-flex items-center gap-1.5 text-sm font-medium text-muted"
    >
      <ArrowLeft size={14} />
      Back to reports
    </Link>
  );
}
