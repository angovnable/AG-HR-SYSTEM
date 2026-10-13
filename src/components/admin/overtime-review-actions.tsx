"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveOvertime, rejectOvertime } from "@/lib/overtime/actions";
import {
  formatMinutes,
  nairobiLocalToIso,
  quoteOvertime,
  wholeMinutesBetween,
} from "@/lib/overtime/calc";
import { Button } from "@/components/ui/button";

const INPUT =
  "h-9 w-full rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-primary disabled:opacity-50";

/**
 * Approve / reject one overtime record. Before anything is sent it shows what
 * an approval will pay (the same maths as approve_overtime(), which recomputes
 * it). A record with no clock-out can only be approved with a real end time;
 * any corrected end time needs a reason.
 */
export function OvertimeReviewActions({
  recordId,
  status,
  noClockOut,
  countedFromIso,
  workedMinutes,
  ratePerHour,
  maxHoursPerDay,
}: {
  recordId: string;
  status: "open" | "pending";
  noClockOut: boolean;
  countedFromIso: string;
  /** Minutes between counted-from and the recorded clock-out; null when there is none. */
  workedMinutes: number | null;
  ratePerHour: number;
  maxHoursPerDay: number;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "approve" | "reject">("idle");
  const [correct, setCorrect] = useState(noClockOut);
  const [endValue, setEndValue] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // An open record can only be rejected until the employee clocks out.
  const canApprove = status === "pending" || noClockOut;

  const endIso = correct ? nairobiLocalToIso(endValue) : null;
  const minutes = correct
    ? endIso
      ? wholeMinutesBetween(countedFromIso, endIso)
      : null
    : workedMinutes;
  const quote = minutes != null ? quoteOvertime(minutes, ratePerHour, maxHoursPerDay) : null;

  function approve() {
    setError(null);
    startTransition(async () => {
      const result = await approveOvertime({
        recordId,
        correctedEnd: correct ? endValue : undefined,
        reason: reason || undefined,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  function reject() {
    setError(null);
    startTransition(async () => {
      const result = await rejectOvertime(recordId, reason);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  if (mode === "idle") {
    return (
      <div className="flex gap-2">
        <Button size="md" variant="secondary" onClick={() => setMode("reject")}>
          Reject
        </Button>
        {canApprove && (
          <Button size="md" onClick={() => setMode("approve")}>
            Approve
          </Button>
        )}
      </div>
    );
  }

  return (
    <div className="w-full max-w-sm space-y-2 text-left">
      {mode === "approve" && (
        <>
          {!noClockOut && (
            <label className="flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" checked={correct} onChange={(e) => setCorrect(e.target.checked)} />
              Correct the end time
            </label>
          )}
          {correct && (
            <div className="space-y-1">
              <label className="block text-xs text-muted" htmlFor={`end-${recordId}`}>
                Real end time (Nairobi)
              </label>
              <input
                id={`end-${recordId}`}
                type="datetime-local"
                value={endValue}
                onChange={(e) => setEndValue(e.target.value)}
                className={INPUT}
              />
            </div>
          )}
          {correct && (
            <input
              placeholder="Reason for the correction"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={INPUT}
            />
          )}
          <p className="text-xs text-muted" aria-live="polite">
            {quote && quote.paidMinutes > 0
              ? `Will pay KES ${quote.amount.toLocaleString()} for ${formatMinutes(quote.paidMinutes)}${
                  quote.capped ? ` (capped — ${formatMinutes(quote.workedMinutes)} worked)` : ""
                }.`
              : correct
                ? "Enter the end time to see the amount."
                : "No overtime minutes to pay."}
          </p>
        </>
      )}
      {mode === "reject" && (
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
          <Button size="md" loading={isPending} disabled={!quote || quote.paidMinutes < 1} onClick={approve}>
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
