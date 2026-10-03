/**
 * Phase 24 (FR-BLK-01 .. FR-BLK-06) — pure helpers for the chunked bulk
 * payslip run. No database, no React: the server actions produce
 * ChunkItemResults, the client folds them with `applyResults`, and the
 * outcome wording lives here so it is unit-tested.
 *
 * Why chunks: there is no queue or worker in this stack, so the browser drives
 * the run — it asks the server to process BATCH_CHUNK_SIZE employees at a
 * time. Each chunk is a short request (no timeout on 200 employees), progress
 * is real, and a closed tab only stops the run; it never leaves a half-written
 * file (each payslip is one upload + one row).
 */

export const BATCH_CHUNK_SIZE = 10;
/** Server-side ceiling for one chunk request, whatever the client sends. */
export const MAX_CHUNK_SIZE = 15;

export type BatchMode = "final" | "provisional";

export type ChunkItemStatus =
  /** A PDF was rendered and stored (new, stale, or forced). */
  | "generated"
  /** Final run: a current file already existed — nothing to do. */
  | "unchanged"
  /** Provisional run: the payslip rendered without error (nothing stored). */
  | "checked"
  /** Not applicable to this employee (no base salary, no closed pay record). */
  | "skipped"
  | "failed";

export type ChunkItemResult = {
  employeeId: string;
  name: string;
  status: ChunkItemStatus;
  /** Human reason for skipped / failed items. */
  reason?: string;
};

export type BatchProgress = {
  total: number;
  processed: number;
  generated: number;
  unchanged: number;
  checked: number;
  skipped: ChunkItemResult[];
  failed: ChunkItemResult[];
};

export function emptyProgress(total: number): BatchProgress {
  return { total, processed: 0, generated: 0, unchanged: 0, checked: 0, skipped: [], failed: [] };
}

/** Splits ids into consecutive chunks of at most `size` (default BATCH_CHUNK_SIZE). */
export function chunkIds<T>(ids: readonly T[], size: number = BATCH_CHUNK_SIZE): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new Error("Chunk size must be a positive integer.");
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/** Folds one chunk's results into the running progress (pure — returns a new object). */
export function applyResults(progress: BatchProgress, results: readonly ChunkItemResult[]): BatchProgress {
  const next: BatchProgress = {
    ...progress,
    skipped: [...progress.skipped],
    failed: [...progress.failed],
  };
  for (const r of results) {
    next.processed += 1;
    if (r.status === "generated") next.generated += 1;
    else if (r.status === "unchanged") next.unchanged += 1;
    else if (r.status === "checked") next.checked += 1;
    else if (r.status === "skipped") next.skipped.push(r);
    else next.failed.push(r);
  }
  return next;
}

/** 0–100, rounded down so the bar never claims "done" early. */
export function progressPercent(p: BatchProgress): number {
  if (p.total <= 0) return 100;
  return Math.min(100, Math.floor((p.processed / p.total) * 100));
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The one-line outcome shown when a run finishes (or is cancelled). */
export function summaryText(p: BatchProgress, mode: BatchMode, cancelled: boolean): string {
  const parts: string[] = [];
  if (mode === "final") {
    parts.push(`${p.generated} generated`);
    parts.push(`${p.unchanged} already up to date`);
  } else {
    parts.push(`${plural(p.checked, "payslip", "payslips")} checked`);
  }
  if (p.skipped.length > 0) parts.push(`${p.skipped.length} skipped`);
  if (p.failed.length > 0) parts.push(`${p.failed.length} failed`);
  const base = parts.join(", ") + ".";
  if (!cancelled) return base;
  const remaining = Math.max(0, p.total - p.processed);
  return `Stopped with ${plural(remaining, "employee", "employees")} not processed. ${base}`;
}

/** Normalises an unknown thrown value into a short message. */
export function errorMessage(err: unknown, fallback = "Unknown error"): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err) return err;
  return fallback;
}
