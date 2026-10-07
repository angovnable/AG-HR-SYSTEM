import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database.types";

/**
 * Phase 25 — reads the ONE balance definition (leave_balances() in 0026) and
 * maps it to plain numbers. /me/leave and the admin report both go through
 * this, so they reconcile exactly: an employee sees the same row an admin does.
 *
 * Runs under the caller's RLS: an employee gets only their own rows, org staff
 * get their organisation's.
 */

export type LeaveBalance = {
  employeeId: string;
  departmentId: string | null;
  leaveTypeId: string;
  leaveTypeName: string;
  /** Stable key of the three fixed types (annual / sick / emergency); null on archived legacy types. */
  leaveTypeKey: string | null;
  typeActive: boolean;
  isUnlimited: boolean;
  year: number;
  entitlement: number;
  /** Per-worker override for the year, or null when the organisation default applies. */
  overrideDays: number | null;
  allowance: number;
  adjustments: number;
  approved: number;
  pending: number;
  /** Phase 29: company-closure days charged to this balance (Annual only; 0 otherwise). */
  closureDays: number;
  /** null for an unlimited type. */
  remaining: number | null;
};

export async function loadLeaveBalances(
  supabase: SupabaseClient<Database>,
  year: number,
  employeeId?: string,
): Promise<LeaveBalance[]> {
  const { data, error } = await supabase.rpc("leave_balances", {
    p_year: year,
    ...(employeeId ? { p_employee: employeeId } : {}),
  });
  if (error) throw new Error(error.message);

  return (data ?? []).map((r) => ({
    employeeId: r.employee_id,
    departmentId: r.department_id,
    leaveTypeId: r.leave_type_id,
    leaveTypeName: r.leave_type_name,
    leaveTypeKey: r.leave_type_key,
    typeActive: r.type_active,
    isUnlimited: r.is_unlimited,
    year: r.year,
    entitlement: Number(r.entitlement),
    overrideDays: r.override_days == null ? null : Number(r.override_days),
    allowance: Number(r.allowance),
    adjustments: Number(r.adjustments),
    approved: Number(r.approved),
    pending: Number(r.pending),
    closureDays: Number(r.closure_days ?? 0),
    remaining: r.remaining == null ? null : Number(r.remaining),
  }));
}
