"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { nairobiToday } from "@/lib/payroll/period";
import { validateNightShiftSettings, validateShiftDate } from "@/lib/night-shifts/calc";

/**
 * Phase 31 (FR-NSH-03 .. FR-NSH-10) — writes for night shifts.
 *
 * Every write goes through a SECURITY DEFINER function (0032) that checks the
 * caller's organisation and role, validates, writes the change and appends the
 * audit_log entry in one transaction. night_shifts has no client write policy,
 * so a direct table write is impossible. The checks here only give a friendlier
 * message sooner; the database is the authority.
 */

type ActionResult = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMIN_ROLES = ["org_admin", "hr_admin", "super_admin"] as const;

function refresh() {
  revalidatePath("/admin/night-shifts");
  revalidatePath("/admin/payroll");
  revalidatePath("/me/night-shifts");
  revalidatePath("/me/payslip");
  revalidatePath("/me");
}

/** The employee applies for their own night shift (FR-NSH-04). */
export async function applyForNightShift(input: { shiftDate: string; note?: string }): Promise<ActionResult> {
  await requireProfile();
  const problem = validateShiftDate(input.shiftDate, nairobiToday(), true);
  if (problem) return { ok: false, error: problem };

  const supabase = await createClient();
  const { error } = await supabase.rpc("apply_night_shift", {
    p_shift_date: input.shiftDate,
    p_employee: null,
    p_note: input.note?.trim() || null,
  });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

/** An admin records an agreed night shift on an employee's behalf (FR-NSH-04). */
export async function recordNightShiftForEmployee(input: {
  employeeId: string;
  shiftDate: string;
  note?: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!UUID.test(input.employeeId)) return { ok: false, error: "Choose an employee." };
  const problem = validateShiftDate(input.shiftDate, nairobiToday(), false);
  if (problem) return { ok: false, error: problem };

  const supabase = await createClient();
  const { error } = await supabase.rpc("apply_night_shift", {
    p_shift_date: input.shiftDate,
    p_employee: input.employeeId,
    p_note: input.note?.trim() || null,
  });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

/** The employee withdraws a pending application until the shift date begins. */
export async function withdrawNightShift(shiftId: string): Promise<ActionResult> {
  await requireProfile();
  if (!UUID.test(shiftId)) return { ok: false, error: "Invalid night shift." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_night_shift", { p_shift: shiftId });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

export type ApproveNightFacts = {
  amount: number;
  payPeriod: string;
  /** Total of any late/absent deduction already written for the following day (history is not rewritten). */
  nextDayDeduction: number | null;
};

/** Approve the shift as a whole, once its date has passed (FR-NSH-05). */
export async function approveNightShift(
  shiftId: string,
): Promise<{ ok: true; facts: ApproveNightFacts } | { ok: false; error: string }> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!UUID.test(shiftId)) return { ok: false, error: "Invalid night shift." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("approve_night_shift", { p_shift: shiftId });
  if (error) return { ok: false, error: error.message };

  const j = (data ?? {}) as Record<string, unknown>;
  refresh();
  return {
    ok: true,
    facts: {
      amount: Number(j.amount ?? 0),
      payPeriod: String(j.pay_period ?? ""),
      nextDayDeduction: j.next_day_deduction == null ? null : Number(j.next_day_deduction),
    },
  };
}

export async function rejectNightShift(shiftId: string, reason: string): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!UUID.test(shiftId)) return { ok: false, error: "Invalid night shift." };
  if (!reason.trim()) return { ok: false, error: "A reason is required — the employee is told it." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("reject_night_shift", { p_shift: shiftId, p_reason: reason });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

/** A wrong approval is reversed with a reason, never deleted (mirrors overtime and bonuses). */
export async function reverseNightShift(shiftId: string, reason: string): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!UUID.test(shiftId)) return { ok: false, error: "Invalid night shift." };
  if (!reason.trim()) return { ok: false, error: "A reason is required to reverse a night shift." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("reverse_night_shift", { p_shift: shiftId, p_reason: reason });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

/** The flat amount (0 = off) and the time from which an evening clock-in belongs to the night shift. */
export async function updateNightShiftSettings(input: { amount: number; windowStart: string }): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  const problem = validateNightShiftSettings(input);
  if (problem) return { ok: false, error: problem };

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_night_shift_settings", {
    p_amount: input.amount,
    p_window_start: input.windowStart,
  });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}
