"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import type { EmploymentType, RowStatus } from "@/lib/types/enums";

type ActionResult = { ok: true } | { ok: false; error: string };

/** FR-ORG-01 — Admin defines a department (optionally under a parent). */
export async function createDepartment(input: {
  name: string;
  parentDepartmentId?: string | null;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase.from("departments").insert({
    organization_id: requester.organization_id,
    name: input.name,
    parent_department_id: input.parentDepartmentId || null,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/departments");
  return { ok: true };
}

/** Deactivate/reactivate a department — same soft-delete pattern as work locations. */
export async function setDepartmentStatus(
  departmentId: string,
  status: RowStatus,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("departments")
    .update({ status })
    .eq("id", departmentId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/departments");
  return { ok: true };
}

/** FR-ORG-02 — Admin defines a position under a department. */
export async function createPosition(input: {
  departmentId: string;
  title: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase.from("positions").insert({
    organization_id: requester.organization_id,
    department_id: input.departmentId,
    title: input.title,
  });

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/departments");
  return { ok: true };
}

/** Deactivate/reactivate a position — same soft-delete pattern as departments. */
export async function setPositionStatus(
  positionId: string,
  status: RowStatus,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  const supabase = await createClient();
  const { error } = await supabase
    .from("positions")
    .update({ status })
    .eq("id", positionId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/departments");
  return { ok: true };
}

/**
 * FR-ORG-03/04/05 — Admin assigns an employee's department, position,
 * reporting manager, employment type, and contract dates. A single
 * action rather than one per field: these five columns are edited
 * together on the employee detail page's one form, unlike work location
 * or base salary (Phase 1/3), which are independent, list-inline edits.
 *
 * Goes through the regular server client (not the admin/service-role
 * client) so RLS — specifically profiles_guard_self_update, which blocks
 * a non-admin from editing these columns on their own row — is what
 * actually enforces this, exactly as setEmployeeStatus (auth/actions.ts)
 * already does for the status column.
 */
export async function updateEmployeeOrgInfo(
  employeeId: string,
  input: {
    departmentId: string | null;
    positionId: string | null;
    reportingManagerId: string | null;
    employmentType: EmploymentType;
    contractStartDate: string | null; // "YYYY-MM-DD"
    contractEndDate: string | null; // "YYYY-MM-DD"
  },
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (input.reportingManagerId === employeeId) {
    return { ok: false, error: "An employee cannot be their own manager." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({
      department_id: input.departmentId,
      position_id: input.positionId,
      reporting_manager_id: input.reportingManagerId,
      employment_type: input.employmentType,
      contract_start_date: input.contractStartDate,
      contract_end_date: input.contractEndDate,
    })
    .eq("id", employeeId);

  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/employees");
  revalidatePath(`/admin/employees/${employeeId}`);
  return { ok: true };
}
