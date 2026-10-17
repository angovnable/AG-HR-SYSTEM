"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveNightShift, rejectNightShift } from "@/lib/night-shifts/actions";
import { Button } from "@/components/ui/button";

const INPUT =
  "h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-primary disabled:opacity-50";

/**
 * Approve (as a whole, once the shift date has passed) or reject (with a reason)
 * one night shift. Approval shows the flat amount it will pay before anything is
 * sent. If the following day was already closed with a deduction, the result
 * says so, because approval never rewrites history.
 */
export function NightShiftReviewActions({
  shiftId,
  canApprove,
  approvableFromLabel,
  amount,
}: {
  shiftId: string;
  /** False until the shift date has passed. */
  canApprove: boolean;
  approvableFromLabel: string;
  /** The flat amount in force now (what an approval pays). */
  amount: number;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "approve" | "reject">("idle");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function approve() {
    setError(null);
    startTransition(async () => {
      const result = await approveNightShift(shiftId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (result.facts.nextDayDeduction && result.facts.nextDayDeduction > 0) {
        setNotice(
          `Approved. The following day was already closed with a deduction of KES ${result.facts.nextDayDeduction.toLocaleString()} — reverse it on Payroll if it should not stand.`,
        );
        setMode("idle");
        return;
      }
      router.refresh();
    });
  }

  function reject() {
    setError(null);
    startTransition(async () => {
      const result = await rejectNightShift(shiftId, reason);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  if (notice) {
    return (
      <div className="max-w-sm space-y-2 text-left">
        <p className="rounded-lg bg-status-amber-bg px-3 py-2 text-xs text-status-amber">{notice}</p>
        <Button size="md" variant="secondary" onClick={() => router.refresh()}>
          Done
        </Button>
      </div>
    );
  }

  if (mode === "idle") {
    return (
      <div className="flex flex-col items-end gap-1">
        <div className="flex gap-2">
          <Button size="md" variant="secondary" onClick={() => setMode("reject")}>
            Reject
          </Button>
          <Button size="md" disabled={!canApprove} onClick={() => setMode("approve")}>
            Approve
          </Button>
        </div>
        {!canApprove && <p className="text-xs text-muted">Can be approved from {approvableFromLabel}.</p>}
      </div>
    );
  }

  return (
    <div className="w-full max-w-sm space-y-2 text-left">
      {mode === "approve" ? (
        <p className="text-xs text-muted" aria-live="polite">
          Will pay a flat KES {amount.toLocaleString()} for the whole shift, whatever the hours, into the month the shift
          started in. The following day becomes a rest day.
        </p>
      ) : (
        <input
          placeholder="Reason (the employee is told it)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className={INPUT}
        />
      )}
      {error && <p className="text-xs text-status-red">{error}</p>}
      <div className="flex gap-2">
        <Button
          size="md"
          variant="secondary"
          disabled={isPending}
          onClick={() => {
            setMode("idle");
            setError(null);
            setReason("");
          }}
        >
          Cancel
        </Button>
        {mode === "approve" ? (
          <Button size="md" loading={isPending} onClick={approve}>
            Confirm approval
          </Button>
        ) : (
          <Button size="md" variant="danger" loading={isPending} disabled={!reason.trim()} onClick={reject}>
            Confirm rejection
          </Button>
        )}
      </div>
    </div>
  );
}
