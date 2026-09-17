"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  createKpiDefinition,
  setKpiDefinitionStatus,
  updateReviewCycleSetting,
  openReviewCycle,
} from "@/lib/performance/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { KPI_TARGET_TYPE_LABEL } from "@/lib/types/enums";
import type { KpiTargetType, ReviewCycle, RowStatus } from "@/lib/types/enums";

type Department = { id: string; name: string };
type Kpi = {
  id: string;
  name: string;
  description: string | null;
  department_id: string | null;
  target_type: KpiTargetType;
  status: RowStatus;
};

const TARGET_TYPES: KpiTargetType[] = ["rating", "numeric", "percentage", "boolean"];

export function PerformanceManager({
  departments,
  kpis,
  reviewCycle,
}: {
  departments: Department[];
  kpis: Kpi[];
  reviewCycle: ReviewCycle;
}) {
  const router = useRouter();
  const departmentName = new Map(departments.map((d) => [d.id, d.name]));

  // --- KPI form ---
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [targetType, setTargetType] = useState<KpiTargetType>("rating");
  const [kpiError, setKpiError] = useState<string | null>(null);
  const [kpiLoading, setKpiLoading] = useState(false);

  async function handleCreateKpi(e: React.FormEvent) {
    e.preventDefault();
    setKpiError(null);
    setKpiLoading(true);
    const result = await createKpiDefinition({
      name,
      description,
      departmentId: departmentId || null,
      targetType,
    });
    setKpiLoading(false);
    if (!result.ok) {
      setKpiError(result.error);
      return;
    }
    setName("");
    setDescription("");
    router.refresh();
  }

  async function handleToggleStatus(kpiId: string, status: RowStatus) {
    await setKpiDefinitionStatus(kpiId, status === "active" ? "inactive" : "active");
    router.refresh();
  }

  // --- Cycle setting ---
  const [cycle, setCycle] = useState<ReviewCycle>(reviewCycle);
  const [cycleSaving, setCycleSaving] = useState(false);

  async function handleCycleChange(value: ReviewCycle) {
    setCycle(value);
    setCycleSaving(true);
    await updateReviewCycleSetting(value);
    setCycleSaving(false);
  }

  // --- Open a cycle ---
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [openError, setOpenError] = useState<string | null>(null);
  const [openLoading, setOpenLoading] = useState(false);
  const [openMessage, setOpenMessage] = useState<string | null>(null);

  async function handleOpenCycle(e: React.FormEvent) {
    e.preventDefault();
    setOpenError(null);
    setOpenMessage(null);
    setOpenLoading(true);
    const result = await openReviewCycle({ periodStart, periodEnd });
    setOpenLoading(false);
    if (!result.ok) {
      setOpenError(result.error);
      return;
    }
    setOpenMessage(
      result.created
        ? `Cycle opened — ${result.created} review${result.created === 1 ? "" : "s"} created.`
        : "Cycle already open for this period — no new reviews created.",
    );
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">Review cycle length</p>
          <select
            value={cycle}
            onChange={(e) => handleCycleChange(e.target.value as ReviewCycle)}
            disabled={cycleSaving}
            className="h-9 rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
          >
            <option value="quarterly">Quarterly</option>
            <option value="annual">Annual</option>
          </select>
        </div>
        <p className="text-xs text-muted">
          A suggested period length — opening a cycle below still lets you pick any date range.
        </p>
      </Card>

      <Card className="space-y-3">
        <p className="text-sm font-medium">Open a review cycle</p>
        <p className="text-xs text-muted">
          Creates a self-assessment for every active employee, and a manager review for every
          employee who has a reporting manager assigned (Departments &amp; positions page).
          Safe to re-run for the same period — it only fills in what&apos;s missing.
        </p>
        <form onSubmit={handleOpenCycle} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          {openError && <p className="text-xs text-status-red">{openError}</p>}
          <div className="flex-1">
            <Label htmlFor="periodStart">Period start</Label>
            <Input
              id="periodStart"
              type="date"
              value={periodStart}
              onChange={(e) => setPeriodStart(e.target.value)}
              required
            />
          </div>
          <div className="flex-1">
            <Label htmlFor="periodEnd">Period end</Label>
            <Input
              id="periodEnd"
              type="date"
              value={periodEnd}
              onChange={(e) => setPeriodEnd(e.target.value)}
              required
            />
          </div>
          <Button type="submit" loading={openLoading}>
            Open cycle
          </Button>
        </form>
        {openMessage && <p className="text-xs text-status-green">{openMessage}</p>}
      </Card>

      <Card className="space-y-3">
        <p className="text-sm font-medium">KPIs</p>
        <div className="divide-y divide-border">
          {kpis.map((kpi) => (
            <div key={kpi.id} className="flex items-center justify-between py-2.5 first:pt-0">
              <div>
                <p className="text-sm font-medium">{kpi.name}</p>
                <p className="text-xs text-muted">
                  {kpi.department_id ? departmentName.get(kpi.department_id) ?? "Unknown dept" : "Org-wide"}
                  {" · "}
                  {KPI_TARGET_TYPE_LABEL[kpi.target_type]}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleToggleStatus(kpi.id, kpi.status)}
                className="text-xs font-medium text-muted underline underline-offset-2"
              >
                {kpi.status === "active" ? "Deactivate" : "Reactivate"}
              </button>
            </div>
          ))}
          {kpis.length === 0 && <p className="text-sm text-muted">No KPIs yet — add one below.</p>}
        </div>

        <form
          onSubmit={handleCreateKpi}
          className="flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-end sm:flex-wrap"
        >
          {kpiError && <p className="text-xs text-status-red">{kpiError}</p>}
          <div className="flex-1 basis-full sm:basis-auto">
            <Label htmlFor="kpiName">KPI name</Label>
            <Input id="kpiName" value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="flex-1 basis-full sm:basis-auto">
            <Label htmlFor="kpiDept">Scope</Label>
            <select
              id="kpiDept"
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
            >
              <option value="">Org-wide</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex-1 basis-full sm:basis-auto">
            <Label htmlFor="kpiTargetType">Target type</Label>
            <select
              id="kpiTargetType"
              value={targetType}
              onChange={(e) => setTargetType(e.target.value as KpiTargetType)}
              className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary"
            >
              {TARGET_TYPES.map((t) => (
                <option key={t} value={t}>
                  {KPI_TARGET_TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
          <div className="basis-full">
            <Label htmlFor="kpiDescription">Description (optional)</Label>
            <Input
              id="kpiDescription"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <Button type="submit" loading={kpiLoading}>
            Add KPI
          </Button>
        </form>
      </Card>
    </div>
  );
}
