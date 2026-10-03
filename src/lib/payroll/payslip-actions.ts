"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { isValidPeriod } from "@/lib/payroll/period";
import { ensurePayslipDocument, renderPayslipPdf } from "@/lib/payroll/payslip";
import { PAYSLIP_EMPLOYEE_COLUMNS, type EmployeeForPayslip } from "@/lib/payroll/payslip-data";
import {
  MAX_CHUNK_SIZE,
  errorMessage,
  type BatchMode,
  type ChunkItemResult,
} from "@/lib/payroll/payslip-batch";

type ActionResult<T = undefined> = T extends undefined
  ? { ok: true } | { ok: false; error: string }
  : { ok: true; data: T } | { ok: false; error: string };

/**
 * FR-PAY-03 (employee side) — get a short-lived download link for the
 * caller's own payslip for `period` ("YYYY-MM"). A CLOSED month's PDF is
 * generated and stored on first request and returned as a signed URL; an
 * OPEN month is provisional, is never stored, and returns the streaming
 * /api/payslip URL instead (Phase 23). Mirrors
 * getEmployeeDocumentUrl in lib/documents/actions.ts (Phase 9) — same
 * "resolve to a signed URL, never a public one" pattern — plus the
 * generate-on-first-request step this phase adds.
 *
 * Uses the caller's own (RLS-scoped) client, not the service-role client:
 * an employee inserting an employee_documents/storage row with
 * profile_id = their own id and document_type = 'payslip' is already
 * permitted by Phase 9's policies (payslip is not a restricted type), so
 * no elevated access is needed here.
 */
export async function getOrCreateMyPayslipUrl(period: string): Promise<ActionResult<{ url: string }>> {
  const profile = await requireProfile();
  if (!isValidPeriod(period)) return { ok: false, error: "Invalid pay period." };

  const supabase = await createClient();
  const { data: employee } = await supabase
    .from("profiles")
    .select(
      "id, organization_id, full_name, base_salary, job_title, department_id, employment_type",
    )
    .eq("id", profile.id)
    .single();
  if (!employee) return { ok: false, error: "Could not load your profile." };
  if (employee.base_salary == null) {
    return { ok: false, error: "Your base salary hasn't been set yet — contact your administrator." };
  }

  try {
    const ensured = await ensurePayslipDocument(supabase, {
      organizationId: employee.organization_id,
      employee,
      period,
      uploadedBy: profile.id,
    });

    // Open month: the payslip is provisional and is never stored (Phase 23),
    // so hand back the streaming route, which renders it fresh every time.
    if (ensured.kind === "provisional") {
      return { ok: true, data: { url: `/api/payslip?month=${period}` } };
    }

    const { data, error } = await supabase.storage
      .from("employee-documents")
      .createSignedUrl(ensured.filePath, 60 * 5);
    if (error || !data) return { ok: false, error: error?.message ?? "Could not create the download link." };

    revalidatePath("/me/documents");
    return { ok: true, data: { url: data.signedUrl } };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to generate the payslip." };
  }
}

/**
 * Phase 24 (FR-BLK-01 .. FR-BLK-06) — chunked bulk payslip generation.
 *
 * The browser drives the run (there is no queue or worker in this stack):
 *   1. startPayslipBatch()    takes the per-period lock and returns the targets
 *   2. processPayslipChunk()  called repeatedly with <= 10 employees each
 *   3. finishPayslipBatch()   releases the lock and writes the audit entry
 *
 * Every step is admin-only and runs under the caller's RLS, so a run can only
 * ever touch the caller's own organisation. The lock, heartbeat, counts and
 * audit row live in SQL (0025) — the client cannot forge them.
 */

const ADMIN_ROLES = ["org_admin", "hr_admin", "super_admin"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BatchTarget = { id: string; name: string };

export type StartedBatch = {
  runId: string;
  mode: BatchMode;
  /** Employees to process, in name order. */
  targets: BatchTarget[];
  /** Active employees with no base salary — reported as skipped, never attempted. */
  noSalary: BatchTarget[];
};

/**
 * Takes the lock for (organisation, period) and lists who to process.
 *
 * mode "final" needs a CLOSED period and stores PDFs; mode "provisional" is
 * for an OPEN period, renders each payslip to prove it can be produced, and
 * stores and notifies nothing (an open month's payslip is never cached — see
 * payslip.tsx). `onlyIds` re-runs a subset (the "Retry failed" button).
 */
export async function startPayslipBatch(input: {
  period: string;
  mode: BatchMode;
  force?: boolean;
  onlyIds?: string[];
}): Promise<ActionResult<StartedBatch>> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!isValidPeriod(input.period)) return { ok: false, error: "Invalid pay period." };
  if (input.mode !== "final" && input.mode !== "provisional") return { ok: false, error: "Invalid mode." };
  if (input.onlyIds && !input.onlyIds.every((id) => UUID.test(id))) return { ok: false, error: "Invalid employee." };

  const supabase = await createClient();
  const { data: runId, error: startError } = await supabase.rpc("start_payslip_batch", {
    p_period: input.period,
    p_mode: input.mode,
    p_force: Boolean(input.force),
  });
  if (startError || !runId) return { ok: false, error: startError?.message ?? "Could not start the run." };

  const { data: employees, error } = await supabase
    .from("profiles")
    .select("id, full_name, base_salary")
    .eq("role", "employee")
    .eq("status", "active")
    .order("full_name");
  if (error) {
    await supabase.rpc("finish_payslip_batch", { p_run: runId, p_status: "failed" });
    return { ok: false, error: error.message };
  }

  const only = input.onlyIds ? new Set(input.onlyIds) : null;
  const eligible = (employees ?? []).filter((e) => !only || only.has(e.id));
  const targets = eligible.filter((e) => e.base_salary != null).map((e) => ({ id: e.id, name: e.full_name }));
  const noSalary = eligible.filter((e) => e.base_salary == null).map((e) => ({ id: e.id, name: e.full_name }));

  if (noSalary.length > 0) {
    await supabase.rpc("touch_payslip_batch", { p_run: runId, p_generated: 0, p_skipped: noSalary.length, p_failed: 0 });
  }

  return { ok: true, data: { runId, mode: input.mode, targets, noSalary } };
}

/**
 * Processes one chunk (at most MAX_CHUNK_SIZE employees, sequentially —
 * react-pdf rendering is CPU-bound, so parallel renders only risk the
 * memory/time limit). One employee failing never stops the chunk: it is
 * recorded with its reason and the rest carry on.
 *
 * Final mode: ensurePayslipDocument() renders only when no current file
 * exists (a file older than the closed snapshot counts as stale) or when
 * `force` is set. Employees whose PDF was actually rendered are then
 * notified, once per closing of the month (the SQL function dedupes).
 */
export async function processPayslipChunk(input: {
  runId: string;
  period: string;
  employeeIds: string[];
  force?: boolean;
}): Promise<ActionResult<{ results: ChunkItemResult[]; notified: number }>> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!isValidPeriod(input.period)) return { ok: false, error: "Invalid pay period." };
  if (!UUID.test(input.runId)) return { ok: false, error: "Invalid run." };
  if (input.employeeIds.length === 0 || input.employeeIds.length > MAX_CHUNK_SIZE) {
    return { ok: false, error: `A chunk must contain 1 to ${MAX_CHUNK_SIZE} employees.` };
  }
  if (!input.employeeIds.every((id) => UUID.test(id))) return { ok: false, error: "Invalid employee." };

  const supabase = await createClient();

  // The run's own row decides the mode — never trust the client for it.
  const { data: run } = await supabase
    .from("payslip_batch_runs")
    .select("mode, period, status, force")
    .eq("id", input.runId)
    .maybeSingle();
  if (!run || run.status !== "running" || run.period !== input.period) {
    return { ok: false, error: "This payslip run is no longer in progress. Start a new run." };
  }
  const mode = run.mode as BatchMode;
  const force = mode === "final" && run.force;

  const { data: rows } = await supabase
    .from("profiles")
    .select(PAYSLIP_EMPLOYEE_COLUMNS)
    .in("id", input.employeeIds)
    .eq("role", "employee")
    .eq("status", "active")
    .returns<EmployeeForPayslip[]>();
  const byId = new Map((rows ?? []).map((e) => [e.id, e]));

  const results: ChunkItemResult[] = [];
  for (const id of input.employeeIds) {
    const employee = byId.get(id);
    if (!employee) {
      results.push({ employeeId: id, name: "Unknown employee", status: "failed", reason: "Employee not found or no longer active." });
      continue;
    }
    const base = { employeeId: id, name: employee.full_name };
    if (employee.base_salary == null) {
      results.push({ ...base, status: "skipped", reason: "No base salary set." });
      continue;
    }
    try {
      if (mode === "provisional") {
        await renderPayslipPdf(supabase, employee, input.period);
        results.push({ ...base, status: "checked" });
        continue;
      }
      const ensured = await ensurePayslipDocument(supabase, {
        organizationId: requester.organization_id,
        employee,
        period: input.period,
        uploadedBy: requester.id,
        force,
      });
      if (ensured.kind === "provisional") {
        results.push({ ...base, status: "skipped", reason: "No closed pay record for this period (joined after it closed?)." });
      } else {
        results.push({ ...base, status: ensured.rendered ? "generated" : "unchanged" });
      }
    } catch (err) {
      results.push({ ...base, status: "failed", reason: errorMessage(err, "Failed to generate the payslip.") });
    }
  }

  let notified = 0;
  const readyIds = results.filter((r) => r.status === "generated").map((r) => r.employeeId);
  if (mode === "final" && readyIds.length > 0) {
    const { data } = await supabase.rpc("notify_payslips_ready", {
      p_run: input.runId,
      p_period: input.period,
      p_employee_ids: readyIds,
    });
    notified = data ?? 0;
  }

  const { error: touchError } = await supabase.rpc("touch_payslip_batch", {
    p_run: input.runId,
    p_generated: results.filter((r) => r.status === "generated" || r.status === "checked").length,
    p_skipped: results.filter((r) => r.status === "unchanged" || r.status === "skipped").length,
    p_failed: results.filter((r) => r.status === "failed").length,
  });
  if (touchError) return { ok: false, error: touchError.message };

  return { ok: true, data: { results, notified } };
}

/** Releases the lock and writes the audit entry. Safe to call twice. */
export async function finishPayslipBatch(
  runId: string,
  status: "completed" | "cancelled" | "failed",
): Promise<ActionResult<{ generated: number; skipped: number; failed: number }>> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!UUID.test(runId)) return { ok: false, error: "Invalid run." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("finish_payslip_batch", { p_run: runId, p_status: status });
  if (error) return { ok: false, error: error.message };

  const counts = (data ?? {}) as { generated?: number; skipped?: number; failed?: number };
  revalidatePath("/admin/payroll");
  revalidatePath("/admin/documents");
  return {
    ok: true,
    data: { generated: counts.generated ?? 0, skipped: counts.skipped ?? 0, failed: counts.failed ?? 0 },
  };
}
