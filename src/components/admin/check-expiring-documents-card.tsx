"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { checkExpiringDocumentsNow } from "@/lib/documents/actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export function CheckExpiringDocumentsCard() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleRun() {
    setLoading(true);
    setError(null);
    setResult(null);

    const outcome = await checkExpiringDocumentsNow();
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
        <p className="text-sm font-medium">Check expiring documents & contracts</p>
        <p className="text-xs text-muted">
          Scans every organization for documents and contracts entering
          their expiry alert window and notifies the employee plus that
          organization&apos;s Admins. Scheduled nightly via pg_cron (see
          supabase/cron-setup.sql) once set up — use this to backfill a
          missed run or to test before that&apos;s configured. Safe to
          re-run — already-alerted documents and contracts are skipped.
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
      <Button onClick={handleRun} loading={loading}>
        Run check now
      </Button>
    </Card>
  );
}
