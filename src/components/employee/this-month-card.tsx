"use client";

import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Amount, SalaryToggle } from "@/components/employee/salary-visibility";
import type { MonthSummary } from "@/lib/payroll/month-summary";

const kes = (n: number) => `KES ${n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

function monthLabel(period: string): string {
  const [year, month] = period.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/**
 * FR-NTF-04 — month-to-date bonuses, deductions and projected net. Pure
 * presentation: pass it figures from summarizeMonth() (or the payslip page's
 * own totals, which use the same netPay()) and mount <PayEventRefresh> on the
 * page so it updates live.
 *
 * The money figures are hidden until the employee taps the eye button (see
 * salary-visibility.tsx); the labels and counts stay visible.
 */
export function ThisMonthCard({ summary, showPayslipLink = true }: { summary: MonthSummary; showPayslipLink?: boolean }) {
  return (
    <Card className="space-y-2">
      <div className="flex items-baseline justify-between">
        <p className="text-sm font-medium">This month — {monthLabel(summary.period)}</p>
        <div className="flex items-center gap-1">
          <SalaryToggle />
          {showPayslipLink && (
            <Link href={`/me/payslip?month=${summary.period}`} className="px-1 text-xs font-medium text-accent hover:underline">
              Payslip
            </Link>
          )}
        </div>
      </div>

      <div className="flex justify-between text-sm">
        <span className="text-muted">Bonuses{summary.bonusCount > 0 ? ` (${summary.bonusCount})` : ""}</span>
        <Amount className="text-status-green" value={`+${kes(summary.bonuses)}`} />
      </div>
      {summary.overtimeCount > 0 && (
        <div className="flex justify-between text-sm">
          <span className="text-muted">Overtime ({summary.overtimeCount})</span>
          <Amount className="text-status-green" value={`+${kes(summary.overtime)}`} />
        </div>
      )}
      {summary.nightShiftCount > 0 && (
        <div className="flex justify-between text-sm">
          <span className="text-muted">Night shifts ({summary.nightShiftCount})</span>
          <Amount className="text-status-green" value={`+${kes(summary.nightShift)}`} />
        </div>
      )}
      <div className="flex justify-between text-sm">
        <span className="text-muted">Deductions{summary.deductionCount > 0 ? ` (${summary.deductionCount})` : ""}</span>
        <Amount className="text-status-red" value={`-${kes(summary.deductions)}`} />
      </div>
      {summary.convertedCount > 0 && (
        <p className="text-xs text-muted">
          {summary.convertedCount === 1
            ? "1 deduction is a late day counted as an absent day (converted from lateness)."
            : `${summary.convertedCount} deductions are late days counted as absent days (converted from lateness).`}
        </p>
      )}

      {summary.net != null ? (
        <div className="flex justify-between border-t border-border pt-2 text-sm font-semibold">
          <span>Projected net</span>
          <Amount value={kes(summary.net)} />
        </div>
      ) : (
        <p className="border-t border-border pt-2 text-xs text-muted">
          Your base salary hasn&apos;t been set yet, so no net figure is shown.
        </p>
      )}
      <p className="text-xs text-muted">So far this month — updates as bonuses, overtime, night shifts and deductions are recorded.</p>
    </Card>
  );
}
