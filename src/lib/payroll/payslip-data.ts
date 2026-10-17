import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database.types";
import { periodBounds } from "@/lib/payroll/period";
import {
  buildPayslipModel,
  type PayslipEmployee,
  type PayslipModel,
  type RawBonus,
  type RawDeduction,
  type RawNightShift,
  type RawOvertime,
} from "@/lib/payroll/payslip-model";

/**
 * Phase 23 — loads everything one payslip needs and returns a PayslipModel.
 *
 * This is the single data path behind the PDF (payslip.tsx), the on-screen
 * /me/payslip page, and (via the same model rules) the "Provisional" stamp:
 *
 *  - Closed month (a pay_period_entries snapshot exists for the employee):
 *    figures come from the frozen snapshot, so the payslip is immutable.
 *  - Otherwise: live deductions and bonuses, and the model is flagged
 *    `provisional` so the PDF/page say so. A provisional payslip is never
 *    cached (see payslip.tsx) — storing one is what produced stale files.
 *
 * Runs under the CALLER's RLS: an employee loads their own month, an admin
 * loads any employee in their organisation.
 */

export type EmployeeForPayslip = {
  id: string;
  organization_id: string;
  full_name: string;
  base_salary: number | null;
  job_title: string | null;
  department_id: string | null;
  employment_type: string | null;
};

/** The profile columns the payslip needs — keep in step with EmployeeForPayslip. */
export const PAYSLIP_EMPLOYEE_COLUMNS =
  "id, organization_id, full_name, base_salary, job_title, department_id, employment_type";

export type LoadedPayslip = {
  model: PayslipModel;
  employee: PayslipEmployee;
};

type SnapshotDeductionLine = {
  work_date: string;
  type: string;
  amount: number | string;
  reason: string | null;
  hours_late?: number | null;
  /** Added to snapshot lines by 0029; absent on periods closed earlier. */
  late_minutes?: number | null;
  converted_from_lateness?: boolean | null;
};

type SnapshotOvertimeLine = {
  work_date: string;
  minutes: number;
  amount: number | string;
};

type SnapshotNightShiftLine = {
  work_date: string;
  amount: number | string;
};

type SnapshotBonusLine = {
  category: string;
  reason: string;
  amount: number | string;
};

export async function loadPayslip(
  supabase: SupabaseClient<Database>,
  employee: EmployeeForPayslip,
  period: string,
): Promise<LoadedPayslip> {
  const { start, end } = periodBounds(period);

  const [{ data: entry }, departmentName] = await Promise.all([
    supabase
      .from("pay_period_entries")
      .select("base_salary, total_deductions, total_bonuses, total_overtime, total_night_shift, bonus_lines, overtime_lines, night_shift_lines, lines")
      .eq("employee_id", employee.id)
      .eq("period", period)
      .maybeSingle(),
    resolveDepartmentName(supabase, employee, end),
  ]);

  const payslipEmployee: PayslipEmployee = {
    fullName: employee.full_name,
    departmentName,
    jobTitle: employee.job_title,
    employmentType: employee.employment_type,
  };

  if (entry) {
    // Closed month: frozen snapshot is the source of truth. Reversed rows are
    // not in the snapshot, so they are only counted (for the footnote).
    const [reversedDeductions, reversedBonuses, reversedOvertime, reversedNight] = await Promise.all([
      supabase
        .from("deductions")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", employee.id)
        .eq("is_reversed", true)
        .gte("work_date", start)
        .lte("work_date", end),
      supabase
        .from("bonuses")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", employee.id)
        .eq("is_reversed", true)
        .eq("pay_period", period),
      supabase
        .from("overtime_records")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", employee.id)
        .eq("is_reversed", true)
        .eq("pay_period", period),
      supabase
        .from("night_shifts")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", employee.id)
        .eq("is_reversed", true)
        .eq("pay_period", period),
    ]);

    const deductions: RawDeduction[] = ((entry.lines ?? []) as SnapshotDeductionLine[]).map((l) => ({
      work_date: l.work_date,
      deduction_type: l.type,
      amount: Number(l.amount),
      hours_late: l.hours_late ?? null,
      adjustment_reason: l.reason,
      late_minutes: l.late_minutes ?? null,
      converted_from_lateness: l.converted_from_lateness ?? false,
    }));
    const bonuses: RawBonus[] = ((entry.bonus_lines ?? []) as SnapshotBonusLine[]).map((b) => ({
      category: b.category,
      reason: b.reason,
      amount: Number(b.amount),
    }));

    const overtime: RawOvertime[] = ((entry.overtime_lines ?? []) as SnapshotOvertimeLine[]).map((o) => ({
      work_date: o.work_date,
      minutes: Number(o.minutes),
      amount: Number(o.amount),
    }));

    const nightShifts: RawNightShift[] = ((entry.night_shift_lines ?? []) as SnapshotNightShiftLine[]).map((n) => ({
      work_date: n.work_date,
      amount: Number(n.amount),
    }));

    return {
      employee: payslipEmployee,
      model: buildPayslipModel({
        period,
        baseSalary: entry.base_salary == null ? null : Number(entry.base_salary),
        deductions,
        bonuses,
        overtime,
        nightShifts,
        reversedCount:
          (reversedDeductions.count ?? 0) +
          (reversedBonuses.count ?? 0) +
          (reversedOvertime.count ?? 0) +
          (reversedNight.count ?? 0),
        provisional: false,
        frozenTotals: {
          bonuses: Number(entry.total_bonuses),
          deductions: Number(entry.total_deductions),
          overtime: Number(entry.total_overtime),
          nightShift: Number(entry.total_night_shift),
        },
      }),
    };
  }

  // Open (or not-yet-snapshotted) month: live data.
  const [{ data: deductionRows }, { data: bonusRows }, { data: overtimeRows }, { data: nightRows }] = await Promise.all([
    supabase
      .from("deductions")
      .select("work_date, deduction_type, amount, hours_late, adjustment_reason, is_reversed, late_minutes, converted_from_lateness")
      .eq("employee_id", employee.id)
      .gte("work_date", start)
      .lte("work_date", end)
      .order("work_date"),
    supabase
      .from("bonuses")
      .select("category, reason, amount, is_reversed")
      .eq("employee_id", employee.id)
      .eq("pay_period", period)
      .order("created_at"),
    supabase
      .from("overtime_records")
      .select("work_date, paid_minutes, amount, is_reversed")
      .eq("employee_id", employee.id)
      .eq("pay_period", period)
      .eq("status", "approved")
      .order("work_date"),
    supabase
      .from("night_shifts")
      .select("shift_date, amount, is_reversed")
      .eq("employee_id", employee.id)
      .eq("pay_period", period)
      .eq("status", "approved")
      .order("shift_date"),
  ]);

  const liveDeductions = deductionRows ?? [];
  const liveBonuses = bonusRows ?? [];
  const liveOvertime = overtimeRows ?? [];
  const liveNight = nightRows ?? [];

  return {
    employee: payslipEmployee,
    model: buildPayslipModel({
      period,
      baseSalary: employee.base_salary == null ? null : Number(employee.base_salary),
      deductions: liveDeductions
        .filter((d) => !d.is_reversed)
        .map((d) => ({
          work_date: d.work_date,
          deduction_type: d.deduction_type,
          amount: Number(d.amount),
          hours_late: d.hours_late,
          adjustment_reason: d.adjustment_reason,
          late_minutes: d.late_minutes,
          converted_from_lateness: d.converted_from_lateness,
        })),
      bonuses: liveBonuses
        .filter((b) => !b.is_reversed)
        .map((b) => ({ category: b.category, reason: b.reason, amount: Number(b.amount) })),
      overtime: liveOvertime
        .filter((o) => !o.is_reversed)
        .map((o) => ({ work_date: o.work_date, minutes: o.paid_minutes ?? 0, amount: Number(o.amount ?? 0) })),
      nightShifts: liveNight
        .filter((n) => !n.is_reversed)
        .map((n) => ({ work_date: n.shift_date, amount: Number(n.amount ?? 0) })),
      reversedCount:
        liveDeductions.filter((d) => d.is_reversed).length +
        liveBonuses.filter((b) => b.is_reversed).length +
        liveOvertime.filter((o) => o.is_reversed).length +
        liveNight.filter((n) => n.is_reversed).length,
      provisional: true,
    }),
  };
}

// FR-EMP-05: the payslip shows the department the employee belonged to at the
// END of the pay period (employee_department_on reads the reallocation
// history), so moving someone later never rewrites a past payslip. The legacy
// free-text profiles.department column is deliberately NOT a fallback: it is
// frozen, so it would resurrect stale data for anyone since unassigned.
async function resolveDepartmentName(
  supabase: SupabaseClient<Database>,
  employee: EmployeeForPayslip,
  periodEnd: string,
): Promise<string | null> {
  const { data: departmentId } = await supabase.rpc("employee_department_on", {
    p_employee_id: employee.id,
    p_date: periodEnd,
  });
  const resolvedId = departmentId ?? employee.department_id;
  if (!resolvedId) return null;
  const { data } = await supabase.from("departments").select("name").eq("id", resolvedId).maybeSingle();
  return data?.name ?? null;
}
