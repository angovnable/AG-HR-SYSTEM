"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";

type ActionResult = { ok: true } | { ok: false; error: string };

/** FR-REP-03 — Admin adds a public holiday/rest day. */
export async function createPublicHoliday(input: {
  name: string;
  date: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!input.name.trim()) return { ok: false, error: "Name is required." };
  if (!input.date) return { ok: false, error: "Date is required." };

  const supabase = await createClient();
  const { error } = await supabase.from("public_holidays").insert({
    organization_id: requester.organization_id,
    name: input.name,
    holiday_date: input.date,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/settings");
  return { ok: true };
}

/** FR-REP-03 — Admin removes a public holiday. */
export async function deletePublicHoliday(holidayId: string): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase.from("public_holidays").delete().eq("id", holidayId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/settings");
  return { ok: true };
}

/**
 * Phase 29 (FR-CLS-04) — add the holidays the admin ticked on the "suggested
 * Kenyan public holidays" list. Dates already recorded are left alone (the
 * table is unique per organisation and date), so this is safe to repeat.
 */
export async function addPublicHolidays(
  holidays: { name: string; date: string }[],
): Promise<{ ok: true; added: number } | { ok: false; error: string }> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const clean = holidays
    .map((h) => ({ name: h.name.trim(), date: h.date }))
    .filter((h) => h.name && /^\d{4}-\d{2}-\d{2}$/.test(h.date));
  if (clean.length === 0) return { ok: false, error: "Pick at least one holiday to add." };
  if (clean.length > 60) return { ok: false, error: "Add at most 60 holidays at a time." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("public_holidays")
    .upsert(
      clean.map((h) => ({ organization_id: requester.organization_id, name: h.name, holiday_date: h.date })),
      { onConflict: "organization_id,holiday_date", ignoreDuplicates: true },
    )
    .select("id");

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/settings");
  revalidatePath("/admin/closures");
  return { ok: true, added: data?.length ?? 0 };
}
