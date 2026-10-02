"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Unlock } from "lucide-react";
import { closePayPeriod, reopenPayPeriod } from "@/lib/payroll/actions";
import { Button } from "@/components/ui/button";

/**
 * Phase 19 — status badge plus the Close / Reopen controls for one pay
 * month on /admin/payroll. The database is the real gatekeeper (it refuses
 * an early close, a missing reason, a non-admin); this just surfaces its
 * error text. `canClose` only decides whether the Close button is offered.
 */
export function PayPeriodControls({
  period,
  status,
  canClose,
  closeAllowedLabel,
  closedAt,
}: {
  period: string;
  status: "open" | "closed";
  canClose: boolean;
  closeAllowedLabel: string;
  closedAt: string | null;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);
  const [reason, setReason] = useState("");

  async function run(fn: () => ReturnType<typeof closePayPeriod>) {
    setLoading(true);
    setError(null);
    const result = await fn();
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setReopening(false);
    setReason("");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-1 sm:items-end">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={
            "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium " +
            (status === "closed" ? "bg-background text-muted" : "bg-background text-status-green")
          }
        >
          {status === "closed" ? <Lock size={12} /> : <Unlock size={12} />}
          {status === "closed" ? "Closed" : "Open"}
        </span>
        {status === "open" ? (
          <Button
            type="button"
            variant="secondary"
            loading={loading}
            disabled={!canClose}
            onClick={() => {
              if (window.confirm(`Close ${period}? Its figures will be frozen into payslips until you reopen it.`)) {
                void run(() => closePayPeriod(period));
              }
            }}
          >
            <Lock size={14} />
            Close period
          </Button>
        ) : (
          !reopening && (
            <Button type="button" variant="secondary" onClick={() => setReopening(true)}>
              <Unlock size={14} />
              Reopen
            </Button>
          )
        )}
      </div>
      {status === "open" && !canClose && (
        <p className="text-xs text-muted">Can be closed {closeAllowedLabel}.</p>
      )}
      {status === "closed" && closedAt && (
        <p className="text-xs text-muted">Closed {closedAt} (EAT)</p>
      )}
      {reopening && (
        <div className="flex flex-col gap-2 sm:items-end">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for reopening (required)"
            className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary sm:w-72"
          />
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={() => setReopening(false)}>
              Cancel
            </Button>
            <Button type="button" loading={loading} disabled={!reason.trim()} onClick={() => run(() => reopenPayPeriod(period, reason))}>
              Reopen period
            </Button>
          </div>
        </div>
      )}
      {error && <p className="max-w-sm text-xs text-status-red sm:text-right">{error}</p>}
    </div>
  );
}
