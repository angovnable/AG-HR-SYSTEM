"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { bulkReviewLeaveRequests } from "@/lib/leave/actions";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LeaveReviewActions } from "@/components/admin/leave-review-actions";
import { formatDays, type ApprovalPreviewLine } from "@/lib/leave/balance";

export type PendingLeaveRequest = {
  id: string;
  employeeName: string;
  leaveTypeName: string;
  startDate: string;
  endDate: string;
  daysRequested: number;
  reason: string;
  /** Phase 27: the employee's balance for this type before / after approving (empty for an unlimited type). */
  balancePreview: ApprovalPreviewLine[];
};

/**
 * SRS 4.1.2, Heuristic 7 — Flexibility and efficiency of use: lets an
 * Admin clear routine, uncontested leave requests in one action instead of
 * reviewing each individually. Per-row Approve/Reject/comment stays
 * available for anything that needs individual judgment.
 */
export function LeaveBulkReview({ pending }: { pending: PendingLeaveRequest[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pendingDecision, setPendingDecision] = useState<"approved" | "rejected" | null>(null);
  const [isPending, startTransition] = useTransition();

  const allSelected = pending.length > 0 && selected.size === pending.length;

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(pending.map((r) => r.id)));
  }

  function handleBulkDecision(decision: "approved" | "rejected") {
    setError(null);
    setPendingDecision(decision);
    const requestIds = Array.from(selected);
    startTransition(async () => {
      const result = await bulkReviewLeaveRequests({ requestIds, decision });
      if (!result.ok) {
        setError(result.error);
        // Keep only the ones that actually failed selected, so the admin
        // can see and retry just those.
        setSelected(new Set(result.failedIds));
        router.refresh();
        return;
      }
      setSelected(new Set());
      if (result.warning) window.alert(result.warning);
      router.refresh();
    });
  }

  if (pending.length === 0) {
    return <Card className="text-center text-sm text-muted">No pending requests.</Card>;
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex items-center gap-2 text-sm text-muted">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={toggleAll}
            className="h-4 w-4 rounded border-border"
          />
          {selected.size > 0 ? `${selected.size} selected` : "Select all"}
        </label>

        {selected.size > 0 && (
          <div className="flex items-center gap-2">
            {error && <p className="text-xs text-status-red">{error}</p>}
            <Button
              size="md"
              variant="secondary"
              onClick={() => handleBulkDecision("rejected")}
              loading={isPending && pendingDecision === "rejected"}
              disabled={isPending}
            >
              Reject selected
            </Button>
            <Button
              size="md"
              onClick={() => handleBulkDecision("approved")}
              loading={isPending && pendingDecision === "approved"}
              disabled={isPending}
            >
              Approve selected
            </Button>
          </div>
        )}
      </div>

      {pending.map((r) => (
        <Card key={r.id} className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={selected.has(r.id)}
              onChange={() => toggle(r.id)}
              disabled={isPending}
              className="mt-1 h-4 w-4 shrink-0 rounded border-border"
              aria-label={`Select ${r.employeeName}'s leave request`}
            />
            <div>
              <p className="text-sm font-medium">
                {r.employeeName} — {r.leaveTypeName}
              </p>
              <p className="text-xs text-muted">
                {r.startDate} to {r.endDate} ({r.daysRequested} working days)
              </p>
              <p className="text-xs text-muted">{r.reason}</p>
              {r.balancePreview.length > 0 && (
                <p className="mt-1 text-xs font-medium" data-testid="balance-preview">
                  {r.leaveTypeName} balance:{" "}
                  {r.balancePreview.map((line, i) => (
                    <span key={line.year}>
                      {i > 0 && "; "}
                      {r.balancePreview.length > 1 && `${line.year}: `}
                      {formatDays(line.before)} → {formatDays(line.after)} days after approving
                    </span>
                  ))}
                  <span className="font-normal text-muted"> (rejecting keeps it at {r.balancePreview.map((l) => formatDays(l.before)).join(" / ")})</span>
                </p>
              )}
            </div>
          </div>
          <LeaveReviewActions requestId={r.id} disabled={isPending && selected.has(r.id)} />
        </Card>
      ))}
    </div>
  );
}
