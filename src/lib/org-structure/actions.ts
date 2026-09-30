"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import type { EmploymentType, Role, RowStatus } from "@/lib/types/enums";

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

/** What the employee edit screen submits — the full state of the record. */
export type EmployeeRecordInput = {
  fullName: string;
  phone: string | null;
  jobTitle: string | null;
  role: Role;
  workLocationId: string | null;
  baseSalary: number | null;
  status: RowStatus;
  departmentId: string | null;
  positionId: string | null;
  reportingManagerId: string | null;
  employmentType: EmploymentType;
  contractStartDate: string | null; // "YYYY-MM-DD"
  contractEndDate: string | null; // "YYYY-MM-DD"
  /** Optional context for a department change (stored in the history row and the audit log). */
  changeNote?: string | null;
  /** When a department change takes effect; defaults to today (Africa/Nairobi). */
  effectiveDate?: string | null;
};

/**
 * FR-EMP-04..07 — the complete employee edit. One atomic database call
 * (update_employee_record, migration 0019) rather than one action per field:
 *   - validation (same-organization department/position/manager/work
 *     location, no reporting loops, valid role/status) lives in the database
 *     so it cannot be bypassed and returns end-user messages;
 *   - a department change writes employee_department_history and an
 *     audit_log entry in the same transaction (via trigger);
 *   - only an Org Admin (or Super Admin) may change `role` — enforced by the
 *     profiles_guard_role_change trigger, not just hidden in the form;
 *   - salary and status changes are audited like the list-inline editors.
 *
 * Runs through the regular server client (never the service-role client) so
 * RLS and the guard triggers apply exactly as they would to any API caller.
 * Email is intentionally not editable here.
 */
export async function updateEmployeeRecord(
  employeeId: string,
  input: EmployeeRecordInput,
): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, ["org_admin", "hr_admin", "super_admin"]);

  if (input.baseSalary != null && (!Number.isFinite(input.baseSalary) || input.baseSalary < 0)) {
    return { ok: false, error: "Enter a valid salary amount." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_employee_record", {
    p_employee_id: employeeId,
    p_full_name: input.fullName,
    p_phone: input.phone,
    p_job_title: input.jobTitle,
    p_role: input.role,
    p_work_location_id: input.workLocationId,
    p_base_salary: input.baseSalary,
    p_status: input.status,
    p_department_id: input.departmentId,
    p_position_id: input.positionId,
    p_reporting_manager_id: input.reportingManagerId,
    p_employment_type: input.employmentType,
    p_contract_start_date: input.contractStartDate,
    p_contract_end_date: input.contractEndDate,
    p_change_note: input.changeNote ?? null,
    p_effective_date: input.effectiveDate || null,
  });

  if (error) return { ok: false, error: error.message };

  revalidatePath("/admin/employees");
  revalidatePath(`/admin/employees/${employeeId}`);
  // A department change changes which department channel the employee sees,
  // and reports group by department.
  revalidatePath("/admin/messages");
  revalidatePath("/me/messages");
  revalidatePath("/admin/reports");
  return { ok: true };
}
