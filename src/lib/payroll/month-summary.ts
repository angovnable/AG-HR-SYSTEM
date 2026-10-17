import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database.types";
import { netPay } from "./bonuses";
import { periodBounds } from "./period";

/**
 * Phase 21 (FR-NTF-04) — the employee's month-to-date pay figures.
 *
 * Same rules as the payslip: reversed rows are excluded, and
 * net = base + bonuses + overtime + night shifts − deductions via netPay(), so the "This month" card
 * cannot disagree with the payslip page for the same month.
 */
export type MonthSummary = {
  period: string;
  hasSalary: boolean;
  base: number;
  bonuses: number;
  /** Phase 30: approved, non-reversed overtime so far. */
  overtime: number;
  /** Phase 31: approved, non-reversed night shifts so far. */
  nightShift: number;
  deductions: number;
  /** Base + bonuses + overtime + night shifts − deductions so far. Null when no base salary is set. */
  net: number | null;
  bonusCount: number;
  overtimeCount: number;
  nightShiftCount: number;
  deductionCount: number;
  /** Phase 28: how many of the deductions are absent days converted from lateness. */
  convertedCount: number;
};

type Money = { amount: number | string; is_reversed?: boolean; converted_from_lateness?: boolean | null };

/** Pure: sums non-reversed rows in integer cents and computes net. */
export function summarizeMonth(input: {
  period: string;
  baseSalary: number | null;
  bonuses: Money[];
  /** Phase 30: rows with status 'approved' only (the loader filters); reversed ones are dropped here. */
  overtime?: Money[];
  /** Phase 31: rows with status 'approved' only (the loader filters); reversed ones are dropped here. */
  nightShifts?: Money[];
  deductions: Money[];
}): MonthSummary {
  const live = (rows: Money[]) => rows.filter((r) => !r.is_reversed);
  const sum = (rows: Money[]) =>
    rows.reduce((cents, r) => cents + Math.round(Number(r.amount) * 100), 0) / 100;

  const bonusRows = live(input.bonuses);
  const deductionRows = live(input.deductions);
  const overtimeRows = live(input.overtime ?? []);
  const nightRows = live(input.nightShifts ?? []);
  const nightShift = sum(nightRows);
  const bonuses = sum(bonusRows);
  const overtime = sum(overtimeRows);
  const deductions = sum(deductionRows);
  const hasSalary = input.baseSalary != null;
  const base = input.baseSalary ?? 0;

  return {
    period: input.period,
    hasSalary,
    base,
    bonuses,
    overtime,
    nightShift,
    deductions,
    net: hasSalary ? netPay(base, bonuses, deductions, overtime, nightShift) : null,
    bonusCount: bonusRows.length,
    overtimeCount: overtimeRows.length,
    nightShiftCount: nightRows.length,
    deductionCount: deductionRows.length,
    convertedCount: deductionRows.filter((r) => r.converted_from_lateness === true).length,
  };
}

/** Loads the live (open-month) figures for one employee under the caller's RLS. */
export async function loadMonthSummary(
  supabase: SupabaseClient<Database>,
  employeeId: string,
  baseSalary: number | null,
  period: string,
): Promise<MonthSummary> {
  const { start, end } = periodBounds(period);
  const [bonusResult, deductionResult, overtimeResult, nightResult] = await Promise.all([
    supabase
      .from("bonuses")
      .select("amount, is_reversed")
      .eq("employee_id", employeeId)
      .eq("pay_period", period),
    supabase
      .from("deductions")
      .select("amount, is_reversed, converted_from_lateness")
      .eq("employee_id", employeeId)
      .gte("work_date", start)
      .lte("work_date", end),
    supabase
      .from("overtime_records")
      .select("amount, is_reversed")
      .eq("employee_id", employeeId)
      .eq("pay_period", period)
      .eq("status", "approved"),
    supabase
      .from("night_shifts")
      .select("amount, is_reversed")
      .eq("employee_id", employeeId)
      .eq("pay_period", period)
      .eq("status", "approved"),
  ]);

  return summarizeMonth({
    period,
    baseSalary,
    bonuses: bonusResult.data ?? [],
    overtime: (overtimeResult.data ?? []).map((o) => ({ amount: o.amount ?? 0, is_reversed: o.is_reversed })),
    nightShifts: (nightResult.data ?? []).map((n) => ({ amount: n.amount ?? 0, is_reversed: n.is_reversed })),
    deductions: deductionResult.data ?? [],
  });
}
