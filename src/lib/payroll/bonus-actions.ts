"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { BONUS_CATEGORIES, type Award, type BonusCategory } from "@/lib/payroll/bonuses";

type ActionResult<T = undefined> = T extends undefined
  ? { ok: true } | { ok: false; error: string }
  : { ok: true; data: T } | { ok: false; error: string };

/**
 * Phase 20 (FR-BON-02/03) — award a bonus to one or many employees. Always
 * lands in the current open pay month; the database function enforces the
 * organization boundary, the reason, the amounts and writes the audit rows
 * in the same transaction (all-or-nothing).
 */
export async function awardBonuses(input: {
  awards: Award[];
  category: BonusCategory;
  reason: string;
}): Promise<ActionResult<{ count: number; total: number; payPeriod: string }>> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!input.reason.trim()) return { ok: false, error: "A reason is required — it appears on the payslip." };
  if (!BONUS_CATEGORIES.includes(input.category)) return { ok: false, error: "Choose a category." };
  if (input.awards.length === 0) return { ok: false, error: "Choose at least one employee." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("award_bonuses", {
    p_awards: input.awards.map((a) => ({ employee_id: a.employeeId, amount: a.amount })),
    p_category: input.category,
    p_reason: input.reason,
  });
  if (error) return { ok: false, error: error.message };

  const result = data as { count: number; total: number; pay_period: string };
  revalidatePath("/admin/payroll");
  revalidatePath("/me/payslip");
  return { ok: true, data: { count: result.count, total: Number(result.total), payPeriod: result.pay_period } };
}

/** Phase 20 (FR-BON-04) — reverse a bonus; the row stays, flagged and explained. */
export async function reverseBonus(bonusId: string, reason: string): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);
  if (!reason.trim()) return { ok: false, error: "A reason is required to reverse a bonus." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("reverse_bonus", { p_bonus_id: bonusId, p_reason: reason });
  if (error) return { ok: false, error: error.message };

  revalidatePath("/admin/payroll");
  revalidatePath("/me/payslip");
  return { ok: true };
}
