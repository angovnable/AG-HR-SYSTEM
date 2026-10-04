import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database.types";
import { netPay } from "./bonuses";
import { periodBounds } from "./period";

/**
 * Phase 21 (FR-NTF-04) — the employee's month-to-date pay figures.
 *
 * Same rules as the payslip: reversed rows are excluded, and
 * net = base + bonuses − deductions via netPay(), so the "This month" card
 * cannot disagree with the payslip page for the same month.
 */
export type MonthSummary = {
  period: string;
  hasSalary: boolean;
  base: number;
  bonuses: number;
  deductions: number;
  /** Base + bonuses − deductions so far. Null when no base salary is set. */
  net: number | null;
  bonusCount: number;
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
  deductions: Money[];
}): MonthSummary {
  const live = (rows: Money[]) => rows.filter((r) => !r.is_reversed);
  const sum = (rows: Money[]) =>
    rows.reduce((cents, r) => cents + Math.round(Number(r.amount) * 100), 0) / 100;

  const bonusRows = live(input.bonuses);
  const deductionRows = live(input.deductions);
  const bonuses = sum(bonusRows);
  const deductions = sum(deductionRows);
  const hasSalary = input.baseSalary != null;
  const base = input.baseSalary ?? 0;

  return {
    period: input.period,
    hasSalary,
    base,
    bonuses,
    deductions,
    net: hasSalary ? netPay(base, bonuses, deductions) : null,
    bonusCount: bonusRows.length,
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
  const [bonusResult, deductionResult] = await Promise.all([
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
  ]);

  return summarizeMonth({
    period,
    baseSalary,
    bonuses: bonusResult.data ?? [],
    deductions: deductionResult.data ?? [],
  });
}
