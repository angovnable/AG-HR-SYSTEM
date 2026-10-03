"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { isValidPeriod } from "@/lib/payroll/period";
import { ensurePayslipDocument } from "@/lib/payroll/payslip";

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
 * FR-PAY-03 (admin side) — bulk-generate payslips for every active
 * employee for `period`, as one admin-triggered action rather than N
 * per-employee button clicks. See payslip.ts's module comment for why
 * this is an in-process loop rather than a real background job: there is
 * no queue/worker in this stack, and every other "batch job" in the app
 * (run_day_close, check_expiring_documents) follows the same
 * "synchronous but named like a job" shape.
 *
 * Skips employees who already have a payslip for this period (idempotent
 * re-runs) unless `force` is set — e.g. after a deduction was corrected
 * and the admin wants that employee's payslip re-rendered. Restricted to
 * org_admin/hr_admin/super_admin, scoped to the caller's own organization
 * by the RLS policies the underlying inserts pass through — unlike
 * run_day_close()/check_expiring_documents(), this one is NOT
 * super-admin-only, since it only ever touches one organization's data.
 */
export async function bulkGeneratePayslips(
  period: string,
  force = false,
): Promise<ActionResult<{ generated: number; skipped: number; failed: number; errors: string[] }>> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);
  if (!isValidPeriod(period)) return { ok: false, error: "Invalid pay period." };

  const supabase = await createClient();

  // Phase 23: only a CLOSED month has a final payslip worth storing. An open
  // month's payslip is provisional and never cached (that is what used to
  // leave employees with stale files), so there is nothing to bulk-generate.
  const { data: payPeriod } = await supabase.from("pay_periods").select("status").eq("period", period).maybeSingle();
  if (payPeriod?.status !== "closed") {
    return {
      ok: false,
      error: `Pay period ${period} isn't closed yet. Payslips for an open month are provisional and aren't stored — close the period first, then generate.`,
    };
  }

  const { data: employees, error } = await supabase
    .from("profiles")
    .select(
      "id, organization_id, full_name, base_salary, job_title, department_id, employment_type",
    )
    .eq("role", "employee")
    .eq("status", "active")
    .order("full_name");
  if (error) return { ok: false, error: error.message };

  let generated = 0;
  let skipped = 0;
  let failed = 0;
  const errors: string[] = [];

  // Sequential, not Promise.all — react-pdf rendering is CPU-bound, and
  // running dozens of renders concurrently in one request is more likely
  // to hit a memory/time limit than to finish meaningfully faster.
  for (const employee of employees ?? []) {
    if (employee.base_salary == null) {
      skipped += 1;
      continue;
    }
    try {
      const result = await ensurePayslipDocument(supabase, {
        organizationId: requester.organization_id,
        employee,
        period,
        uploadedBy: requester.id,
        force,
      });
      if (result.kind === "provisional") skipped += 1;
      else if (result.created || force) generated += 1;
      else skipped += 1;
    } catch (err) {
      failed += 1;
      errors.push(`${employee.full_name}: ${err instanceof Error ? err.message : "unknown error"}`);
    }
  }

  await supabase.from("audit_log").insert({
    organization_id: requester.organization_id,
    actor_id: requester.id,
    action: "payslips_bulk_generated",
    target_table: "employee_documents",
    // target_id is NOT NULL and this action has no single row to point
    // at (it touches every active employee's payslip for the period) —
    // the organization itself is the closest thing to a target, same
    // resolution FR-REP-04's audit viewer already handles for org-wide
    // actions.
    target_id: requester.organization_id,
    metadata: { period, generated, skipped, failed },
  });

  revalidatePath("/admin/payroll");
  revalidatePath("/admin/documents");
  return { ok: true, data: { generated, skipped, failed, errors } };
}
