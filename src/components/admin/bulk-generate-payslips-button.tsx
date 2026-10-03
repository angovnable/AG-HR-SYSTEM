"use client";

import { useRef, useState } from "react";
import { FileText } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  finishPayslipBatch,
  processPayslipChunk,
  startPayslipBatch,
  type BatchTarget,
} from "@/lib/payroll/payslip-actions";
import {
  applyResults,
  chunkIds,
  emptyProgress,
  errorMessage,
  progressPercent,
  summaryText,
  type BatchMode,
  type BatchProgress,
  type ChunkItemResult,
} from "@/lib/payroll/payslip-batch";
import { Button } from "@/components/ui/button";

/**
 * Phase 24 (FR-BLK-01 .. FR-BLK-06) — bulk payslip generation on /admin/payroll.
 *
 * Drives the chunked run from the browser: start (takes the per-period lock)
 * -> N x processPayslipChunk (10 employees each, with a real progress bar and
 * a Cancel button) -> finish (releases the lock, writes the audit entry).
 *
 *  - Closed period: "Generate payslips" stores final PDFs and notifies each
 *    employee. Only missing/stale files are rendered unless "Regenerate
 *    existing" is ticked.
 *  - Open period: only a provisional CHECK is offered, behind an explicit
 *    confirmation. It renders every payslip to prove it can be produced but
 *    stores nothing and notifies nobody (an open month's payslip is never
 *    cached).
 *  - Skipped and failed employees are listed by name with the reason, and
 *    "Retry failed" re-runs just those.
 */

type Phase = "idle" | "confirming" | "running" | "done";

export function BulkGeneratePayslipsButton({ period, isClosed }: { period: string; isClosed: boolean }) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("idle");
  const [force, setForce] = useState(false);
  const [mode, setMode] = useState<BatchMode>(isClosed ? "final" : "provisional");
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancelRef = useRef(false);

  async function run(runMode: BatchMode, onlyIds?: string[]) {
    cancelRef.current = false;
    setCancelled(false);
    setError(null);
    setMode(runMode);
    setPhase("running");

    const started = await startPayslipBatch({ period, mode: runMode, force: runMode === "final" && force, onlyIds });
    if (!started.ok) {
      setError(started.error);
      setPhase("idle");
      return;
    }

    const { runId, targets, noSalary } = started.data;
    const names = new Map<string, BatchTarget>([...targets, ...noSalary].map((t) => [t.id, t]));
    let current = emptyProgress(targets.length + noSalary.length);
    current = applyResults(
      current,
      noSalary.map((t): ChunkItemResult => ({ employeeId: t.id, name: t.name, status: "skipped", reason: "No base salary set." })),
    );
    setProgress(current);

    let finalStatus: "completed" | "cancelled" | "failed" = "completed";
    try {
      for (const ids of chunkIds(targets.map((t) => t.id))) {
        if (cancelRef.current) {
          finalStatus = "cancelled";
          break;
        }
        const chunk = await processPayslipChunk({ runId, period, employeeIds: ids, force: runMode === "final" && force });
        if (!chunk.ok) {
          // A systemic problem (lost lock, expired session): stop and say why
          // rather than marking every remaining employee as failed one by one.
          setError(chunk.error);
          finalStatus = "failed";
          current = applyResults(
            current,
            ids.map((id): ChunkItemResult => ({
              employeeId: id,
              name: names.get(id)?.name ?? "Unknown employee",
              status: "failed",
              reason: chunk.error,
            })),
          );
          setProgress(current);
          break;
        }
        current = applyResults(current, chunk.data.results);
        setProgress(current);
      }
    } catch (err) {
      setError(errorMessage(err, "The run was interrupted."));
      finalStatus = "failed";
    }

    const finished = await finishPayslipBatch(runId, finalStatus);
    if (!finished.ok) setError((prev) => prev ?? finished.error);
    setCancelled(finalStatus === "cancelled");
    setPhase("done");
    router.refresh();
  }

  const percent = progress ? progressPercent(progress) : 0;
  const failedIds = progress?.failed.map((f) => f.employeeId).filter((id) => id !== "") ?? [];

  return (
    <div className="flex flex-col gap-2 sm:items-end">
      {phase === "idle" && (
        <>
          {isClosed ? (
            <>
              <Button type="button" variant="secondary" onClick={() => void run("final")}>
                <FileText size={14} />
                Generate payslips
              </Button>
              <label className="flex items-center gap-1.5 text-xs text-muted">
                <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
                Regenerate existing files
              </label>
            </>
          ) : (
            <Button type="button" variant="secondary" onClick={() => setPhase("confirming")}>
              <FileText size={14} />
              Check provisional payslips
            </Button>
          )}
        </>
      )}

      {phase === "confirming" && (
        <div className="max-w-sm space-y-2 rounded-lg border border-border bg-surface p-3 text-xs sm:text-right">
          <p className="font-medium text-foreground">{period} isn&apos;t closed yet.</p>
          <p className="text-muted">
            Its payslips are provisional, so nothing is saved and no one is notified. This only checks that every
            employee&apos;s payslip can be produced. Close the period to generate the final payslips.
          </p>
          <div className="flex gap-2 sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => setPhase("idle")}>
              Back
            </Button>
            <Button type="button" onClick={() => void run("provisional")}>
              Run provisional check
            </Button>
          </div>
        </div>
      )}

      {(phase === "running" || phase === "done") && progress && (
        <div className="w-full min-w-64 max-w-sm space-y-2 text-xs sm:text-right" aria-live="polite">
          <div
            className="h-2 overflow-hidden rounded-full bg-border"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-label="Payslip generation progress"
          >
            <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
          </div>
          <p className="text-muted">
            {phase === "running"
              ? `${progress.processed} of ${progress.total} employees…`
              : summaryText(progress, mode, cancelled)}
          </p>
          {phase === "running" && (
            <Button type="button" variant="ghost" onClick={() => (cancelRef.current = true)}>
              Cancel
            </Button>
          )}
        </div>
      )}

      {phase === "done" && progress && (
        <div className="w-full max-w-sm space-y-2 text-xs sm:text-right">
          {progress.skipped.length > 0 && (
            <details>
              <summary className="cursor-pointer text-muted">Skipped ({progress.skipped.length})</summary>
              <ul className="mt-1 space-y-0.5 text-muted">
                {progress.skipped.map((s) => (
                  <li key={s.employeeId}>
                    {s.name} — {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {progress.failed.length > 0 && (
            <details open>
              <summary className="cursor-pointer text-status-red">Failed ({progress.failed.length})</summary>
              <ul className="mt-1 space-y-0.5 text-status-red">
                {progress.failed.map((f) => (
                  <li key={f.employeeId}>
                    {f.name} — {f.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="flex gap-2 sm:justify-end">
            {failedIds.length > 0 && (
              <Button type="button" variant="secondary" onClick={() => void run(mode, failedIds)}>
                Retry failed
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setPhase("idle");
                setProgress(null);
                setError(null);
              }}
            >
              Done
            </Button>
          </div>
        </div>
      )}

      {error && <p className="max-w-sm text-xs text-status-red sm:text-right">{error}</p>}
    </div>
  );
}
