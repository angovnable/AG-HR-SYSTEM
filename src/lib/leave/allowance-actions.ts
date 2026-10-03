"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";

/**
 * Phase 25 (FR-LBL-01, FR-LBL-02) — admin changes to leave allowances.
 *
 * Every write goes through a SECURITY DEFINER SQL function (0026) that checks
 * the caller is an administrator of the same organisation, writes the change,
 * and appends the audit_log entry in the same transaction. There is no way to
 * edit a balance directly and no bypass of the over-limit guard: to let
 * someone take more leave, grant an adjustment (recorded and audited).
 */

type ActionResult = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMIN_ROLES = ["org_admin", "hr_admin", "super_admin"] as const;

function validTarget(employeeId: string, leaveTypeId: string, year: number): string | null {
  if (!UUID.test(employeeId) || !UUID.test(leaveTypeId)) return "Invalid employee or leave type.";
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return "Invalid leave year.";
  return null;
}

function refresh() {
  revalidatePath("/admin/reports/leave-balances");
  revalidatePath("/me/leave");
}

/** Append a +/- adjustment (carry-over, compensation days, correction) with a mandatory reason. */
export async function grantLeaveAdjustment(input: {
  employeeId: string;
  leaveTypeId: string;
  year: number;
  days: number;
  reason: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  const invalid = validTarget(input.employeeId, input.leaveTypeId, input.year);
  if (invalid) return { ok: false, error: invalid };
  if (!Number.isFinite(input.days) || input.days === 0) return { ok: false, error: "Enter a number of days (positive or negative)." };
  if (Math.abs(input.days) > 365) return { ok: false, error: "An adjustment can't exceed 365 days." };
  if (!input.reason.trim()) return { ok: false, error: "A reason is required for every adjustment." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("add_leave_adjustment", {
    p_employee: input.employeeId,
    p_leave_type: input.leaveTypeId,
    p_year: input.year,
    p_days: Math.round(input.days * 10) / 10,
    p_reason: input.reason.trim(),
  });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

/** Set (or change) one worker's allowance for one leave type and year. */
export async function setLeaveAllowanceOverride(input: {
  employeeId: string;
  leaveTypeId: string;
  year: number;
  days: number;
  note?: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  const invalid = validTarget(input.employeeId, input.leaveTypeId, input.year);
  if (invalid) return { ok: false, error: invalid };
  if (!Number.isFinite(input.days) || input.days < 0 || input.days > 366) {
    return { ok: false, error: "Allowance must be between 0 and 366 days." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_leave_allowance", {
    p_employee: input.employeeId,
    p_leave_type: input.leaveTypeId,
    p_year: input.year,
    p_days: Math.round(input.days * 10) / 10,
    p_note: input.note?.trim() ?? "",
  });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

/** Remove a worker's override so the organisation default applies again. */
export async function clearLeaveAllowanceOverride(input: {
  employeeId: string;
  leaveTypeId: string;
  year: number;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  const invalid = validTarget(input.employeeId, input.leaveTypeId, input.year);
  if (invalid) return { ok: false, error: invalid };

  const supabase = await createClient();
  const { error } = await supabase.rpc("clear_leave_allowance", {
    p_employee: input.employeeId,
    p_leave_type: input.leaveTypeId,
    p_year: input.year,
  });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

/** Mark a leave type as "no limit" (e.g. unpaid leave) or restore its limit. Audited. */
export async function setLeaveTypeUnlimited(input: { leaveTypeId: string; unlimited: boolean }): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!UUID.test(input.leaveTypeId)) return { ok: false, error: "Invalid leave type." };

  const supabase = await createClient();
  const { data: updated, error } = await supabase
    .from("leave_types")
    .update({ is_unlimited: input.unlimited })
    .eq("id", input.leaveTypeId)
    .eq("organization_id", requester.organization_id)
    .select("id, name")
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!updated) return { ok: false, error: "Leave type not found." };

  await supabase.from("audit_log").insert({
    organization_id: requester.organization_id,
    actor_id: requester.id,
    action: "leave_type_limit_changed",
    target_table: "leave_types",
    target_id: updated.id,
    metadata: { name: updated.name, is_unlimited: input.unlimited },
  });

  revalidatePath("/admin/settings");
  refresh();
  return { ok: true };
}
