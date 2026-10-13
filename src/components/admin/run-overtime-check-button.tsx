"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { runOvertimeCheckNow } from "@/lib/overtime/actions";
import { Button } from "@/components/ui/button";

/** Runs the detector for your organisation now. It also runs by itself every 15 minutes once pg_cron is set up. */
export function RunOvertimeCheckButton() {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function run() {
    setMessage(null);
    setError(null);
    startTransition(async () => {
      const result = await runOvertimeCheckNow();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const s = result.summary;
      setMessage(
        s.opened + s.completed + s.cancelled + s.flagged === 0
          ? "Nothing new."
          : `${s.opened} opened, ${s.completed} completed, ${s.cancelled} cancelled, ${s.flagged} flagged.`,
      );
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="secondary" size="md" onClick={run} loading={isPending}>
        <RefreshCw size={14} />
        Check now
      </Button>
      {message && <p className="text-xs text-muted">{message}</p>}
      {error && <p className="max-w-56 text-right text-xs text-status-red">{error}</p>}
    </div>
  );
}
