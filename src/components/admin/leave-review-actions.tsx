"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { reviewLeaveRequest } from "@/lib/leave/actions";
import { Button } from "@/components/ui/button";

export function LeaveReviewActions({
  requestId,
  disabled = false,
}: {
  requestId: string;
  /** True while a bulk action elsewhere is in flight, to prevent a
   *  double-decision on a request that's also part of the current
   *  selection. */
  disabled?: boolean;
}) {
  const router = useRouter();
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendingDecision, setPendingDecision] = useState<"approved" | "rejected" | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleDecision(decision: "approved" | "rejected") {
    setError(null);
    setPendingDecision(decision);
    startTransition(async () => {
      const result = await reviewLeaveRequest({ requestId, decision, comment: comment || undefined });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      // The request leaves the pending list on refresh, so a warning can't
      // live in this component's state — surface it before it unmounts.
      if (result.warning) window.alert(result.warning);
      router.refresh();
    });
  }

  const busy = isPending || disabled;

  return (
    <div className="flex flex-col items-end gap-1">
      <input
        placeholder="Comment (optional)"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        disabled={busy}
        className="h-8 w-48 rounded-lg border border-border bg-surface px-2 text-xs outline-none focus:border-primary disabled:opacity-50"
      />
      {error && <p className="text-xs text-status-red">{error}</p>}
      <div className="flex gap-2">
        <Button
          size="md"
          variant="secondary"
          onClick={() => handleDecision("rejected")}
          loading={isPending && pendingDecision === "rejected"}
          disabled={busy}
        >
          Reject
        </Button>
        <Button
          size="md"
          onClick={() => handleDecision("approved")}
          loading={isPending && pendingDecision === "approved"}
          disabled={busy}
        >
          Approve
        </Button>
      </div>
    </div>
  );
}
