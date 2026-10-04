"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { isValidPeriod } from "@/lib/payroll/period";
import { validateLatenessSettings } from "./lateness-settings";

type ActionResult = { ok: true } | { ok: false; error: string };

/** FR-PAY-01 — set an employee's base monthly salary. */
export async function updateEmployeeSalary(
  employeeId: string,
  baseSalary: number,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!Number.isFinite(baseSalary) || baseSalary < 0) {
    return { ok: false, error: "Enter a valid salary amount." };
  }

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("profiles")
    .select("base_salary")
    .eq("id", employeeId)
    .single();

  const { error } = await supabase
    .from("profiles")
    .update({ base_salary: baseSalary })
    .eq("id", employeeId);

  if (error) return { ok: false, error: error.message };

  // FR-REP-04 names "salary changes" as one of the required audit-trail
  // categories, same tier as attendance overrides and deduction
  // adjustments — this was the one gap Phase 6's audit viewer surfaced.
  await supabase.from("audit_log").insert({
    organization_id: requester.organization_id,
    actor_id: requester.id,
    action: "salary_changed",
    target_table: "profiles",
    target_id: employeeId,
    metadata: { previous_base_salary: existing?.base_salary ?? null, new_base_salary: baseSalary },
  });

  revalidatePath("/admin/employees");
  return { ok: true };
}

/** The Admin-configurable lateness-rule/working-days/document-expiry/inactivity-timeout knobs behind FR-LAT-01, FR-PAY-04, FR-DOC-04, and FR-AUTH-05 (Phase 15, 28B). */
export async function updateOrganizationSettings(input: {
  /** Phase 28B: length of the flat first lateness block, in minutes (1–480). */
  lateFirstBlockMinutes: number;
  /** Phase 28B: flat KES charged for 1..block minutes late. The per-minute rate is derived, never stored. */
  lateFirstBlockAmountKes: number;
  workingDaysPerMonth: number;
  workingDaysOfWeek: number[];
  documentExpiryAlertDays: number;
  inactivityTimeoutMinutes: number;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const latenessError = validateLatenessSettings({
    blockMinutes: input.lateFirstBlockMinutes,
    blockAmountKes: input.lateFirstBlockAmountKes,
  });
  if (latenessError) return { ok: false, error: latenessError };
  if (input.workingDaysOfWeek.length === 0) {
    return { ok: false, error: "Select at least one working day." };
  }
  if (!Number.isInteger(input.documentExpiryAlertDays) || input.documentExpiryAlertDays <= 0) {
    return { ok: false, error: "Enter a valid number of days for the expiry alert window." };
  }
  // No upper bound, matching documentExpiryAlertDays above — same
  // "just check > 0" minimalism, not a policy judgment that any value is
  // actually sensible.
  if (!Number.isInteger(input.inactivityTimeoutMinutes) || input.inactivityTimeoutMinutes <= 0) {
    return { ok: false, error: "Enter a valid number of minutes for the inactivity timeout." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("organization_settings")
    .update({
      late_first_block_minutes: input.lateFirstBlockMinutes,
      late_first_block_amount_kes: input.lateFirstBlockAmountKes,
      working_days_per_month: input.workingDaysPerMonth,
      working_days_of_week: input.workingDaysOfWeek,
      document_expiry_alert_days: input.documentExpiryAlertDays,
      inactivity_timeout_minutes: input.inactivityTimeoutMinutes,
    })
    .eq("organization_id", requester.organization_id);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/settings");
  revalidatePath("/admin/documents");
  return { ok: true };
}

/**
 * FR-PAY-03's day-close job, triggered manually — for backfilling a
 * missed run or for testing before pg_cron (see supabase/cron-setup.sql)
 * is wired up. Restricted to Super Admin, not Org Admin/HR Admin: unlike
 * every other action in this file, run_day_close() has no per-org filter
 * — it processes every organization on the platform in one call — so
 * this must not be something a single organization's Admin can trigger.
 */
export async function runDayCloseNow(
  workDate?: string,
): Promise<{ ok: true; summary: unknown } | { ok: false; error: string }> {
  const requester = await requireProfile();
  requireRole(requester, ["super_admin"]);

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("run_day_close", {
    p_work_date: workDate,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin");
  revalidatePath("/admin/payroll");
  return { ok: true, summary: data };
}

/** FR-PAY-08 — add a one-off deduction the automatic formulas don't cover. */
export async function createManualDeduction(input: {
  employeeId: string;
  workDate: string;
  amount: number;
  reason: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!input.reason.trim()) {
    return { ok: false, error: "A reason is required." };
  }
  if (!Number.isFinite(input.amount)) {
    return { ok: false, error: "Enter a valid amount." };
  }

  const supabase = await createClient();
  const { data: inserted, error } = await supabase
    .from("deductions")
    .insert({
      organization_id: requester.organization_id,
      employee_id: input.employeeId,
      work_date: input.workDate,
      deduction_type: "manual",
      amount: input.amount,
      is_manual_adjustment: true,
      adjustment_reason: input.reason,
      adjusted_by: requester.id,
    })
    .select("id")
    .single();

  if (error || !inserted) {
    return { ok: false, error: error?.message ?? "Failed to save the deduction." };
  }

  await supabase.from("audit_log").insert({
    organization_id: requester.organization_id,
    actor_id: requester.id,
    action: "manual_deduction_created",
    target_table: "deductions",
    target_id: inserted.id,
    reason: input.reason,
    metadata: { employee_id: input.employeeId, work_date: input.workDate, amount: input.amount },
  });

  revalidatePath("/admin/payroll");
  return { ok: true };
}

/** FR-PAY-08 — reverse a specific deduction, with reason + identity logged. */
export async function reverseDeduction(
  deductionId: string,
  reason: string,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!reason.trim()) {
    return { ok: false, error: "A reason is required to reverse a deduction." };
  }

  const supabase = await createClient();
  const { data: existing } = await supabase
    .from("deductions")
    .select("id, amount, deduction_type, is_reversed")
    .eq("id", deductionId)
    .single();

  if (!existing) return { ok: false, error: "Deduction not found." };
  if (existing.is_reversed) return { ok: false, error: "This deduction was already reversed." };

  const { error } = await supabase
    .from("deductions")
    .update({
      is_reversed: true,
      reversed_reason: reason,
      reversed_by: requester.id,
      reversed_at: new Date().toISOString(),
    })
    .eq("id", deductionId);

  if (error) return { ok: false, error: error.message };

  await supabase.from("audit_log").insert({
    organization_id: requester.organization_id,
    actor_id: requester.id,
    action: "deduction_reversed",
    target_table: "deductions",
    target_id: deductionId,
    reason,
    metadata: { amount: existing.amount, deduction_type: existing.deduction_type },
  });

  revalidatePath("/admin/payroll");
  return { ok: true };
}

/**
 * Phase 19 (FR-PRD-02) — close a pay month. The RPC does the real work and
 * the real checks (admin-only, month has ended, last day-close has run,
 * snapshot written, audited); this just calls it and refreshes the pages.
 */
export async function closePayPeriod(period: string): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);
  if (!isValidPeriod(period)) return { ok: false, error: "Invalid pay period." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("close_pay_period", { p_period: period });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/admin/payroll");
  revalidatePath("/me/payslip");
  return { ok: true };
}

/** Phase 19 (FR-PRD-05) — reopen a closed month; a reason is mandatory and audited. */
export async function reopenPayPeriod(period: string, reason: string): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);
  if (!isValidPeriod(period)) return { ok: false, error: "Invalid pay period." };
  if (!reason.trim()) return { ok: false, error: "Give a reason for reopening this period." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("reopen_pay_period", { p_period: period, p_reason: reason });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/admin/payroll");
  revalidatePath("/me/payslip");
  return { ok: true };
}
