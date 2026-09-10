"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { reviewLeaveRequest } from "@/lib/leave/actions";
import { Button } from "@/components/ui/button";

export function LeaveReviewActions({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleDecision(decision: "approved" | "rejected") {
    setError(null);
    startTransition(async () => {
      const result = await reviewLeaveRequest({ requestId, decision, comment: comment || undefined });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <input
        placeholder="Comment (optional)"
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        className="h-8 w-48 rounded-lg border border-border bg-surface px-2 text-xs outline-none focus:border-primary"
      />
      {error && <p className="text-xs text-status-red">{error}</p>}
      <div className="flex gap-2">
        <Button
          size="md"
          variant="secondary"
          onClick={() => handleDecision("rejected")}
          disabled={isPending}
        >
          Reject
        </Button>
        <Button size="md" onClick={() => handleDecision("approved")} disabled={isPending}>
          Approve
        </Button>
      </div>
    </div>
  );
}
