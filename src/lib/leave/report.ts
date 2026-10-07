import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database.types";
import { loadLeaveBalances } from "@/lib/leave/balances";
import { compareLeaveTypes, type BalanceRow } from "@/lib/leave/balance";

/**
 * Phase 25 (FR-LBL-07) — the organisation-wide leave-balances rows, shared by
 * the report page and its CSV export so the two cannot differ. Built from
 * leave_balances(), the same definition /me/leave reads.
 *
 * `department`: a department id, "none" for unassigned, or empty for everyone.
 */
export async function loadLeaveBalanceRows(
  supabase: SupabaseClient<Database>,
  year: number,
  department?: string,
): Promise<{ rows: BalanceRow[]; departments: { id: string; name: string }[] }> {
  const [balances, { data: people }, { data: departments }] = await Promise.all([
    loadLeaveBalances(supabase, year),
    supabase.from("profiles").select("id, full_name").eq("status", "active"),
    supabase.from("departments").select("id, name").order("name"),
  ]);

  const names = new Map((people ?? []).map((p) => [p.id, p.full_name]));
  const departmentNames = new Map((departments ?? []).map((d) => [d.id, d.name]));

  // Annual, Sick, Emergency order within each employee (Array.sort is stable,
  // so the by-name sort below keeps this order for one employee's rows).
  const rows = balances
    .filter((b) => b.typeActive)
    .sort((a, b) => compareLeaveTypes({ typeKey: a.leaveTypeKey, name: a.leaveTypeName }, { typeKey: b.leaveTypeKey, name: b.leaveTypeName }))
    .filter((b) => {
      if (!department) return true;
      if (department === "none") return b.departmentId === null;
      return b.departmentId === department;
    })
    .map(
      (b): BalanceRow => ({
        employeeId: b.employeeId,
        employeeName: names.get(b.employeeId) ?? "Unknown",
        department: (b.departmentId && departmentNames.get(b.departmentId)) || "Unassigned",
        leaveTypeId: b.leaveTypeId,
        leaveTypeName: b.leaveTypeName,
        isUnlimited: b.isUnlimited,
        allowance: b.allowance,
        override: b.overrideDays !== null,
        adjustments: b.adjustments,
        approved: b.approved,
        pending: b.pending,
        closureDays: b.closureDays,
        remaining: b.remaining,
      }),
    )
    .sort((a, b) => a.employeeName.localeCompare(b.employeeName));

  return { rows, departments: departments ?? [] };
}
