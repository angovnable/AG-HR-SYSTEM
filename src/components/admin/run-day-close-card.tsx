"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { runDayCloseNow } from "@/lib/payroll/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export function RunDayCloseCard() {
  const router = useRouter();
  const [workDate, setWorkDate] = useState(
    () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
  );
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleRun() {
    setLoading(true);
    setError(null);
    setResult(null);

    const outcome = await runDayCloseNow(workDate);
    setLoading(false);

    if (!outcome.ok) {
      setError(outcome.error);
      return;
    }
    setResult(JSON.stringify(outcome.summary));
    router.refresh();
  }

  return (
    <Card className="space-y-3">
      <div>
        <p className="text-sm font-medium">Run day-close manually</p>
        <p className="text-xs text-muted">
          Finalizes absent days and computes deductions for one date,
          across every organization. Scheduled nightly via pg_cron (see
          supabase/cron-setup.sql) once set up — use this to backfill a
          missed run or to test before that&apos;s configured. Safe to
          re-run for the same date.
        </p>
      </div>
      {error && (
        <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
          {error}
        </p>
      )}
      {result && (
        <p className="rounded-lg bg-status-green-bg px-3 py-2 text-xs text-status-green">
          {result}
        </p>
      )}
      <div className="flex items-end gap-2">
        <div>
          <Label htmlFor="dayCloseDate">Date</Label>
          <Input
            id="dayCloseDate"
            type="date"
            value={workDate}
            onChange={(e) => setWorkDate(e.target.value)}
          />
        </div>
        <Button onClick={handleRun} disabled={loading}>
          {loading ? "Running…" : "Run day-close"}
        </Button>
      </div>
    </Card>
  );
}
