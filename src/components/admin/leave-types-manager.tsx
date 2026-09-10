"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createLeaveType } from "@/lib/leave/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export function LeaveTypesManager({
  leaveTypes,
}: {
  leaveTypes: { id: string; name: string; annual_entitlement_days: number }[];
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [days, setDays] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await createLeaveType({
      name,
      annualEntitlementDays: parseFloat(days),
    });

    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setName("");
    setDays("");
    router.refresh();
  }

  return (
    <Card className="space-y-3">
      <p className="text-sm font-medium">Leave types</p>
      <div className="space-y-1">
        {leaveTypes.map((t) => (
          <div key={t.id} className="flex justify-between text-sm">
            <span>{t.name}</span>
            <span className="text-muted">{t.annual_entitlement_days} days/year</span>
          </div>
        ))}
      </div>
      <form onSubmit={handleSubmit} className="flex items-end gap-2 border-t border-border pt-3">
        {error && <p className="text-xs text-status-red">{error}</p>}
        <div className="flex-1">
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
            value={days}
            onChange={(e) => setDays(e.target.value)}
            required
          />
        </div>
        <Button type="submit" disabled={loading}>
          {loading ? "Adding…" : "Add"}
        </Button>
      </form>
    </Card>
  );
}
