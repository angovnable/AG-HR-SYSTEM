import "server-only";
import { renderToBuffer } from "@react-pdf/renderer";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database.types";
import { netPay } from "@/lib/payroll/bonuses";
import { periodBounds } from "@/lib/payroll/period";
import { PayslipDocument, type PayslipData } from "@/lib/payroll/payslip-template";

/**
 * Phase 10 — Payslip PDF Generation (FR-PAY-01 to FR-PAY-03).
 *
 * This module is the one place that knows how to turn a (employee,
 * period) pair into a stored PDF, so both the employee's own download
 * button (payslip-actions.ts:getOrCreateMyPayslipUrl) and the admin
 * batch action (payslip-actions.ts:bulkGeneratePayslips) call the same
 * function rather than duplicating the render/upload/record sequence.
 *
 * Design notes, since this phase deliberately deviates from two things
 * the Extension Guide's other phases established:
 *
 * 1. File path is DETERMINISTIC per (org, employee, period) —
 *    `{org}/{employee}/payslip/{YYYY-MM}.pdf` — rather than the
 *    `{timestamp}-{filename}` convention 0012's comment documents for
 *    every other document_type. A payslip is naturally keyed by its pay
 *    period (an employee has at most one payslip per month), so this
 *    lets "does a payslip already exist for this period" be an exact
 *    lookup instead of a LIKE scan, and lets regeneration be a clean
 *    overwrite (`upsert: true`) instead of an accumulating pile of
 *    timestamped duplicates. It reuses the same bucket, the same
 *    employee_documents table, and the same RLS/signed-URL pattern from
 *    Phase 9 — only the naming rule differs.
 *
 * 2. There is no queue/worker infrastructure anywhere in this codebase —
 *    "background job" elsewhere (run_day_close, check_expiring_documents)
 *    means "a SECURITY DEFINER Postgres function invoked directly from a
 *    server action". PDF rendering can't happen in Postgres, so the
 *    equivalent here is a server action that loops in-process (see
 *    bulkGeneratePayslips). For realistic org sizes this comfortably
 *    finishes inside one request; if org sizes grow enough for that to
 *    stop being true, the next step is a real job queue — out of scope
 *    for this phase.
 */

type DB = Database;
type AnyServerClient = SupabaseClient<DB>;

export function payslipFilePath(organizationId: string, employeeId: string, period: string): string {
  return `${organizationId}/${employeeId}/payslip/${period}.pdf`;
}

function periodLabel(period: string): string {
  const [year, month] = period.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export { periodBounds };

type EmployeeForPayslip = {
  id: string;
  organization_id: string;
  full_name: string;
  base_salary: number | null;
  job_title: string | null;
  department_id: string | null;
  employment_type: string | null;
};

/**
 * Builds the data the PDF template needs for one employee/period, and
 * renders it to a Buffer. Pure w.r.t. storage — callers decide whether
 * (and where) to persist the result.
 */
export async function generatePayslipPdf(
  supabase: AnyServerClient,
  organizationName: string,
  employee: EmployeeForPayslip,
  period: string,
): Promise<Buffer> {
  const { start, end } = periodBounds(period);

  // FR-PRD-04: a closed period is rendered from its snapshot, so the PDF can
  // never drift from what was approved — no matter what happens to live data.
  const { data: entry } = await supabase
    .from("pay_period_entries")
    .select("base_salary, total_deductions, total_bonuses, bonus_lines, net_pay, lines")
    .eq("employee_id", employee.id)
    .eq("period", period)
    .maybeSingle();

  const departmentName = await resolveDepartmentName(supabase, employee, end);

  let rows: { work_date: string; deduction_type: string; amount: number; is_reversed: boolean }[];
  let baseSalary: number;
  let totalDeductions: number;
  let bonuses: { category: string; reason: string; amount: number }[];
  let totalBonuses: number;
  if (entry) {
    const lines = (entry.lines ?? []) as { work_date: string; type: string; amount: number }[];
    rows = lines.map((l) => ({
      work_date: l.work_date,
      deduction_type: l.type,
      amount: Number(l.amount),
      is_reversed: false,
    }));
    baseSalary = Number(entry.base_salary ?? 0);
    totalDeductions = Number(entry.total_deductions);
    bonuses = ((entry.bonus_lines ?? []) as { category: string; reason: string; amount: number }[]).map((b) => ({
      category: b.category,
      reason: b.reason,
      amount: Number(b.amount),
    }));
    totalBonuses = Number(entry.total_bonuses);
  } else {
    const { data: deductions } = await supabase
      .from("deductions")
      .select("work_date, deduction_type, amount, is_reversed")
      .eq("employee_id", employee.id)
      .gte("work_date", start)
      .lte("work_date", end)
      .order("work_date");
    rows = (deductions ?? []).map((d) => ({ ...d, amount: Number(d.amount) }));
    totalDeductions = rows.filter((d) => !d.is_reversed).reduce((sum, d) => sum + d.amount, 0);
    baseSalary = employee.base_salary ?? 0;
    const { data: bonusRows } = await supabase
      .from("bonuses")
      .select("category, reason, amount")
      .eq("employee_id", employee.id)
      .eq("pay_period", period)
      .eq("is_reversed", false)
      .order("created_at");
    bonuses = (bonusRows ?? []).map((b) => ({ ...b, amount: Number(b.amount) }));
    totalBonuses = bonuses.reduce((sum, b) => sum + b.amount, 0);
  }

  const data: PayslipData = {
    organizationName,
    employee: {
      fullName: employee.full_name,
      departmentName,
      jobTitle: employee.job_title,
      employmentType: employee.employment_type,
    },
    periodLabel: periodLabel(period),
    baseSalary,
    bonuses,
    totalBonuses,
    deductions: rows,
    totalDeductions,
    netPay: netPay(baseSalary, totalBonuses, totalDeductions),
    generatedAt: new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 16).replace("T", " ") + " EAT",
  };

  return renderToBuffer(<PayslipDocument data={data} />);
}

// FR-EMP-05: the payslip shows the department the employee belonged to at
// the END of the pay period (employee_department_on reads the reallocation
// history), so moving someone later never rewrites a past payslip. The
// legacy free-text profiles.department column is deliberately NOT a
// fallback any more: it is frozen, so it would resurrect stale data for
// anyone an admin has since unassigned.
async function resolveDepartmentName(
  supabase: AnyServerClient,
  employee: EmployeeForPayslip,
  periodEnd: string,
): Promise<string | null> {
  const { data: departmentId } = await supabase.rpc("employee_department_on", {
    p_employee_id: employee.id,
    p_date: periodEnd,
  });
  const resolvedId = departmentId ?? employee.department_id;
  if (!resolvedId) return null;
  const { data } = await supabase.from("departments").select("name").eq("id", resolvedId).maybeSingle();
  return data?.name ?? null;
}

/**
 * Generates (if missing) and returns the employee_documents row for one
 * employee/period, uploading the PDF under the deterministic path above.
 * `force` re-renders and overwrites even if a row already exists — used
 * by admin regeneration, never by the employee-facing download path
 * (an employee re-downloading the same period should always get back
 * the same file, not trigger a fresh render).
 */
export async function ensurePayslipDocument(
  supabase: AnyServerClient,
  params: {
    organizationId: string;
    organizationName: string;
    employee: EmployeeForPayslip;
    period: string;
    uploadedBy: string;
    force?: boolean;
  },
): Promise<{ documentId: string; filePath: string; created: boolean }> {
  const filePath = payslipFilePath(params.organizationId, params.employee.id, params.period);

  let force = params.force ?? false;
  if (!force) {
    const { data: existing } = await supabase
      .from("employee_documents")
      .select("id, file_path, uploaded_at")
      .eq("file_path", filePath)
      .maybeSingle();
    if (existing) {
      // A PDF made before the period was (re)closed is stale: the snapshot is
      // the source of truth, so re-render once instead of serving old figures.
      const { data: entry } = await supabase
        .from("pay_period_entries")
        .select("created_at")
        .eq("employee_id", params.employee.id)
        .eq("period", params.period)
        .maybeSingle();
      const stale = !!entry && new Date(entry.created_at) > new Date(existing.uploaded_at);
      if (!stale) return { documentId: existing.id, filePath, created: false };
      force = true;
    }
  }

  const pdfBuffer = await generatePayslipPdf(supabase, params.organizationName, params.employee, params.period);

  const { error: uploadError } = await supabase.storage
    .from("employee-documents")
    .upload(filePath, pdfBuffer, { contentType: "application/pdf", upsert: true });
  if (uploadError) throw new Error(uploadError.message);

  if (force) {
    // Overwrite convention for a re-generated period: replace the row's
    // metadata rather than insert a second row against the same
    // (now-overwritten) file_path, which is unique.
    const { data: existing } = await supabase
      .from("employee_documents")
      .select("id")
      .eq("file_path", filePath)
      .maybeSingle();
    if (existing) {
      const { error } = await supabase
        .from("employee_documents")
        .update({ uploaded_by: params.uploadedBy, uploaded_at: new Date().toISOString() })
        .eq("id", existing.id);
      if (error) throw new Error(error.message);
      return { documentId: existing.id, filePath, created: false };
    }
  }

  const { data: inserted, error } = await supabase
    .from("employee_documents")
    .insert({
      organization_id: params.organizationId,
      profile_id: params.employee.id,
      document_type: "payslip",
      file_path: filePath,
      uploaded_by: params.uploadedBy,
      expiry_date: null,
    })
    .select("id")
    .single();
  if (error || !inserted) throw new Error(error?.message ?? "Failed to record the payslip document.");

  return { documentId: inserted.id, filePath, created: true };
}
