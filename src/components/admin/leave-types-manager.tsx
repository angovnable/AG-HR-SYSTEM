"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { setLeaveTypeDays } from "@/lib/leave/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export type LeaveTypeRow = { id: string; name: string; annual_entitlement_days: number };

/**
 * Phase 27 (FR-LTY-02/03) — the three fixed leave types and the days each gives
 * per year. The admin edits only the number of days: types cannot be added,
 * renamed or switched off, and there is no "no limit" option (the database
 * guard enforces the same). A worker who needs a different figure gets a
 * per-worker allowance or an adjustment on the Leave balances report.
 */
export function LeaveTypesManager({ leaveTypes }: { leaveTypes: LeaveTypeRow[] }) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(leaveTypes.map((t) => [t.id, String(t.annual_entitlement_days)])),
  );
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);

  async function save(type: LeaveTypeRow) {
    setError(null);
    setSavedId(null);
    const days = parseFloat(drafts[type.id] ?? "");
    if (!Number.isFinite(days)) {
      setError(`Enter the number of days for ${type.name}.`);
      return;
    }
    setSavingId(type.id);
    const result = await setLeaveTypeDays({ leaveTypeId: type.id, days });
    setSavingId(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSavedId(type.id);
    router.refresh();
  }

  return (
    <Card className="space-y-3">
      <div>
        <p className="text-sm font-medium">Leave days per year</p>
        <p className="text-xs text-muted">
          Every employee has Annual, Sick and Emergency leave. Set how many days each type gives.
        </p>
      </div>
      <div className="space-y-2">
        {leaveTypes.map((t) => {
          const draft = drafts[t.id] ?? "";
          const dirty = draft !== String(t.annual_entitlement_days);
          return (
            <div key={t.id} className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Label htmlFor={`leave-days-${t.id}`}>{t.name}</Label>
                <Input
                  id={`leave-days-${t.id}`}
                  type="number"
                  min={0}
                  max={366}
                  step="0.5"
                  value={draft}
                  onChange={(e) => {
                    setSavedId(null);
                    setDrafts((prev) => ({ ...prev, [t.id]: e.target.value }));
                  }}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                loading={savingId === t.id}
                disabled={!dirty || draft === ""}
                onClick={() => void save(t)}
              >
                Save
              </Button>
              <span className="w-12 pb-2 text-xs text-status-green" aria-live="polite">
                {savedId === t.id ? "Saved" : ""}
              </span>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted">
        Requests that would exceed a worker&apos;s remaining days are blocked. To allow more for one person, grant an
        adjustment on the Leave balances report. A day away without an approved request is an unpaid absence, deducted
        as a day&apos;s wage.
      </p>
      {error && (
        <p className="text-xs text-status-red" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}
