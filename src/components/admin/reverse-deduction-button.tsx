"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { reverseDeduction } from "@/lib/payroll/actions";
import { Button } from "@/components/ui/button";

export function ReverseDeductionButton({ deductionId }: { deductionId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="text-xs font-medium text-primary underline">
        Reverse
      </button>
    );
  }

  function handleReverse() {
    setError(null);
    startTransition(async () => {
      const result = await reverseDeduction(deductionId, reason);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <input
        placeholder="Reason for reversal"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="h-8 w-48 rounded-lg border border-border bg-surface px-2 text-xs outline-none focus:border-primary"
      />
      {error && <p className="text-xs text-status-red">{error}</p>}
      <div className="flex gap-2">
        <button onClick={() => setOpen(false)} className="text-xs text-muted">
          Cancel
        </button>
        <Button size="md" onClick={handleReverse} disabled={isPending}>
          Confirm
        </Button>
      </div>
    </div>
  );
}
