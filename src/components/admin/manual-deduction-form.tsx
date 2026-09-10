"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createManualDeduction } from "@/lib/payroll/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export function ManualDeductionForm({ employeeId }: { employeeId: string }) {
  const router = useRouter();
  const [workDate, setWorkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const result = await createManualDeduction({
      employeeId,
      workDate,
      amount: parseFloat(amount),
      reason,
    });

    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setAmount("");
    setReason("");
    router.refresh();
  }

  return (
    <Card>
      <p className="mb-3 text-sm font-medium">Add manual deduction</p>
      <form onSubmit={handleSubmit} className="space-y-3">
        {error && (
          <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
            {error}
          </p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="mdWorkDate">Date</Label>
            <Input
              id="mdWorkDate"
              type="date"
              required
              value={workDate}
              onChange={(e) => setWorkDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="mdAmount">Amount (KES)</Label>
            <Input
              id="mdAmount"
              type="number"
              step="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </div>
        </div>
        <div>
          <Label htmlFor="mdReason">Reason</Label>
          <Input
            id="mdReason"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <Button type="submit" disabled={loading}>
          {loading ? "Saving…" : "Add deduction"}
        </Button>
      </form>
    </Card>
  );
}
