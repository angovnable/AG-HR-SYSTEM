"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createLeaveType } from "@/lib/leave/actions";
import { setLeaveTypeUnlimited } from "@/lib/leave/allowance-actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

/**
 * Leave types and their organisation-default annual allowance. Phase 25 adds
 * the per-type "No limit" setting (e.g. unpaid leave), so a type with no
 * entitlement is never blocked by the balance guard.
 */
export function LeaveTypesManager({
  leaveTypes,
}: {
  leaveTypes: { id: string; name: string; annual_entitlement_days: number; is_unlimited: boolean }[];
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [days, setDays] = useState("");
  const [unlimited, setUnlimited] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await createLeaveType({
      name,
      annualEntitlementDays: unlimited ? 0 : parseFloat(days),
      isUnlimited: unlimited,
    });

    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setName("");
    setDays("");
    setUnlimited(false);
    router.refresh();
  }

  async function toggleUnlimited(id: string, next: boolean) {
    setError(null);
    setTogglingId(id);
    const result = await setLeaveTypeUnlimited({ leaveTypeId: id, unlimited: next });
    setTogglingId(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  return (
    <Card className="space-y-3">
      <p className="text-sm font-medium">Leave types</p>
      <div className="space-y-2">
        {leaveTypes.map((t) => (
          <div key={t.id} className="flex items-center justify-between gap-3 text-sm">
            <span>{t.name}</span>
            <span className="flex items-center gap-3">
              <span className="text-muted">
                {t.is_unlimited ? "No limit" : `${t.annual_entitlement_days} days/year`}
              </span>
              <Button
                type="button"
                variant="ghost"
                loading={togglingId === t.id}
                onClick={() => void toggleUnlimited(t.id, !t.is_unlimited)}
              >
                {t.is_unlimited ? "Set a limit" : "Make unlimited"}
              </Button>
            </span>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted">
        Requests that would exceed a worker&apos;s remaining days are blocked. To allow more, grant an adjustment on the
        Leave balances report.
      </p>
      {error && <p className="text-xs text-status-red">{error}</p>}
      <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
        <div className="min-w-40 flex-1">
          <Label htmlFor="leaveTypeName">New type</Label>
          <Input id="leaveTypeName" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div className="w-28">
          <Label htmlFor="leaveTypeDays">Days/year</Label>
          <Input
            id="leaveTypeDays"
            type="number"
            min={0}
            step="0.5"
            value={unlimited ? "" : days}
            disabled={unlimited}
            onChange={(e) => setDays(e.target.value)}
            required={!unlimited}
          />
        </div>
        <label className="flex h-10 items-center gap-1.5 text-xs text-muted">
          <input type="checkbox" checked={unlimited} onChange={(e) => setUnlimited(e.target.checked)} />
          No limit
        </label>
        <Button type="submit" loading={loading}>
          Add
        </Button>
      </form>
    </Card>
  );
}
