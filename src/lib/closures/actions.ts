"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";

/**
 * Phase 29 (FR-CLS-01/08/09) — admin writes for company closures.
 *
 * Every write goes through a SECURITY DEFINER function (0030) that checks the
 * caller is an administrator of the same organisation, validates the dates,
 * refuses overlaps, writes the change, notifies the affected employees and
 * appends the audit_log entry in one transaction. A direct table write is
 * impossible (no insert/update/delete policy).
 */

/** What the admin is told right after a save (from the database function). */
export type ClosureSaveFacts = {
  id: string;
  employeesCharged: number;
  notified: number;
  /** Employees whose Annual balance is now below zero and need an adjustment. */
  shortfallEmployees: number;
  /** Automatic late/absent deductions that already exist on closure days (not reversed automatically). */
  existingDeductions: number;
};

type SaveResult = { ok: true; facts: ClosureSaveFacts } | { ok: false; error: string };
type DeleteResult = { ok: true; notified: number } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ADMIN_ROLES = ["org_admin", "hr_admin", "super_admin"] as const;

type ClosureInput = {
  name: string;
  startDate: string;
  endDate: string;
  exemptEmployeeIds: string[];
  reason?: string;
};

function invalid(input: ClosureInput): string | null {
  if (!input.name.trim()) return "Give the closure a name.";
  if (!DATE.test(input.startDate) || !DATE.test(input.endDate)) return "Enter valid start and end dates.";
  if (input.endDate < input.startDate) return "The end date can't be before the start date.";
  if (!input.exemptEmployeeIds.every((id) => UUID.test(id))) return "Invalid employee in the exemption list.";
  return null;
}

function asNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toFacts(data: unknown): ClosureSaveFacts {
  const j = (data ?? {}) as Record<string, unknown>;
  return {
    id: String(j.id ?? ""),
    employeesCharged: asNumber(j.employees_charged),
    notified: asNumber(j.notified),
    shortfallEmployees: asNumber(j.shortfall_employees),
    existingDeductions: asNumber(j.existing_deductions),
  };
}

function refresh() {
  revalidatePath("/admin/closures");
  revalidatePath("/admin/leave");
  revalidatePath("/admin/reports/leave-balances");
  revalidatePath("/me/leave");
}

export async function createClosure(input: ClosureInput): Promise<SaveResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  const problem = invalid(input);
  if (problem) return { ok: false, error: problem };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_company_closure", {
    p_name: input.name.trim(),
    p_start: input.startDate,
    p_end: input.endDate,
    p_exempt: input.exemptEmployeeIds,
    p_reason: input.reason?.trim() || null,
  });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true, facts: toFacts(data) };
}

export async function updateClosure(closureId: string, input: ClosureInput): Promise<SaveResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!UUID.test(closureId)) return { ok: false, error: "Invalid closure." };
  const problem = invalid(input);
  if (problem) return { ok: false, error: problem };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("update_company_closure", {
    p_closure: closureId,
    p_name: input.name.trim(),
    p_start: input.startDate,
    p_end: input.endDate,
    p_exempt: input.exemptEmployeeIds,
    p_reason: input.reason?.trim() || null,
  });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true, facts: toFacts(data) };
}

export async function deleteClosure(closureId: string, reason?: string): Promise<DeleteResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  if (!UUID.test(closureId)) return { ok: false, error: "Invalid closure." };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("delete_company_closure", {
    p_closure: closureId,
    p_reason: reason?.trim() || null,
  });
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true, notified: asNumber((data as Record<string, unknown> | null)?.notified) };
}
