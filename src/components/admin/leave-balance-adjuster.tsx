"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  clearLeaveAllowanceOverride,
  grantLeaveAdjustment,
  setLeaveAllowanceOverride,
} from "@/lib/leave/allowance-actions";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

/**
 * Phase 25 — per-row admin controls on the leave-balances report.
 *
 *  - Adjustment: append a +/- days entry to the ledger with a mandatory reason
 *    (carry-over, compensation days, corrections). This is also how an admin
 *    lets someone exceed the limit — there is no bypass.
 *  - Override: set this worker's whole allowance for the year, or clear it to
 *    fall back to the organisation default.
 *
 * Both are audited server-side.
 */
export function LeaveBalanceAdjuster({
  employeeId,
  employeeName,
  leaveTypeId,
  leaveTypeName,
  year,
  hasOverride,
  currentAllowance,
}: {
  employeeId: string;
  employeeName: string;
  leaveTypeId: string;
  leaveTypeName: string;
  year: number;
  hasOverride: boolean;
  currentAllowance: number;
}) {
  const router = useRouter();
  const [adjDays, setAdjDays] = useState("");
  const [adjReason, setAdjReason] = useState("");
  const [overrideDays, setOverrideDays] = useState(String(currentAllowance));
  const [overrideNote, setOverrideNote] = useState("");
  const [busy, setBusy] = useState<"adjust" | "override" | "clear" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: "adjust" | "override" | "clear") {
    setError(null);
    setBusy(kind);
    const target = { employeeId, leaveTypeId, year };
    const result =
      kind === "adjust"
        ? await grantLeaveAdjustment({ ...target, days: parseFloat(adjDays), reason: adjReason })
        : kind === "override"
          ? await setLeaveAllowanceOverride({ ...target, days: parseFloat(overrideDays), note: overrideNote })
          : await clearLeaveAllowanceOverride(target);
    setBusy(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (kind === "adjust") {
      setAdjDays("");
      setAdjReason("");
    }
    router.refresh();
  }

  const id = `${employeeId}-${leaveTypeId}`;

  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-primary">Adjust</summary>
      <div className="mt-2 w-72 space-y-3 rounded-lg border border-border bg-surface p-3">
        <p className="text-muted">
          {employeeName} — {leaveTypeName} {year}
        </p>
        {error && (
          <p className="rounded bg-status-red-bg px-2 py-1 text-status-red" role="alert">
            {error}
          </p>
        )}

        <div className="space-y-2">
          <p className="font-medium">Grant or deduct days</p>
          <div>
            <Label htmlFor={`adj-days-${id}`}>Days (use − to deduct)</Label>
            <Input
              id={`adj-days-${id}`}
              type="number"
              step="0.5"
              value={adjDays}
              onChange={(e) => setAdjDays(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor={`adj-reason-${id}`}>Reason (required)</Label>
            <Input
              id={`adj-reason-${id}`}
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="e.g. Carry-over from 2025"
            />
          </div>
          <Button
            type="button"
            loading={busy === "adjust"}
            disabled={!adjDays || !adjReason.trim()}
            onClick={() => void run("adjust")}
          >
            Record adjustment
          </Button>
        </div>

        <div className="space-y-2 border-t border-border pt-3">
          <p className="font-medium">Set this worker&apos;s allowance</p>
          <div>
            <Label htmlFor={`ov-days-${id}`}>Days for {year}</Label>
            <Input
              id={`ov-days-${id}`}
              type="number"
              min={0}
              step="0.5"
              value={overrideDays}
              onChange={(e) => setOverrideDays(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor={`ov-note-${id}`}>Note (optional)</Label>
            <Input id={`ov-note-${id}`} value={overrideNote} onChange={(e) => setOverrideNote(e.target.value)} />
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              loading={busy === "override"}
              disabled={overrideDays === ""}
              onClick={() => void run("override")}
            >
              Set allowance
            </Button>
            {hasOverride && (
              <Button type="button" variant="ghost" loading={busy === "clear"} onClick={() => void run("clear")}>
                Use default
              </Button>
            )}
          </div>
        </div>
      </div>
    </details>
  );
}
