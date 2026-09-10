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
