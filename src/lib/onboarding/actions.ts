"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import type { RowStatus } from "@/lib/types/enums";

type ActionResult = { ok: true } | { ok: false; error: string };

// -------------------------------------------------------------------
// Template management (FR-REC-08) — admin-only, same soft-delete
// convention as departments/positions/kpi_definitions. Editing this
// template never touches onboarding_tasks already assigned to an
// in-progress hire (see 0014's comment on that table).
// -------------------------------------------------------------------

export async function createOnboardingChecklistItem(input: {
  taskName: string;
  sortOrder?: number;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (!input.taskName.trim()) {
    return { ok: false, error: "Enter a task name." };
  }

  const supabase = await createClient();
  const { error } = await supabase.from("onboarding_checklists").insert({
    organization_id: requester.organization_id,
    task_name: input.taskName.trim(),
    sort_order: input.sortOrder ?? 0,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/onboarding");
  return { ok: true };
}

export async function setOnboardingChecklistItemStatus(
  itemId: string,
  status: RowStatus,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("onboarding_checklists")
    .update({ status })
    .eq("id", itemId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/onboarding");
  return { ok: true };
}

// -------------------------------------------------------------------
// Per-hire task tracking (FR-REC-10) — admin/HR-only, per the Extension
// Guide (no employee self-service view in this phase).
// -------------------------------------------------------------------

export async function completeOnboardingTask(taskId: string): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("onboarding_tasks")
    .update({ completed_at: new Date().toISOString(), completed_by: requester.id })
    .eq("id", taskId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/onboarding");
  return { ok: true };
}

/** Undo — corrects a task ticked off by mistake. */
export async function uncompleteOnboardingTask(taskId: string): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("onboarding_tasks")
    .update({ completed_at: null, completed_by: null })
    .eq("id", taskId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/onboarding");
  return { ok: true };
}
