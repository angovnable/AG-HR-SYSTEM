"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { withdrawNightShift } from "@/lib/night-shifts/actions";

/** Withdraw a pending application, until the shift date begins. */
export function WithdrawNightShiftButton({ shiftId }: { shiftId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleWithdraw() {
    setError(null);
    startTransition(async () => {
      const result = await withdrawNightShift(shiftId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        onClick={handleWithdraw}
        disabled={isPending}
        className="text-xs font-medium text-status-red underline"
      >
        {isPending ? "Withdrawing…" : "Withdraw"}
      </button>
      {error && <p className="max-w-56 text-right text-xs text-status-red">{error}</p>}
    </div>
  );
}
