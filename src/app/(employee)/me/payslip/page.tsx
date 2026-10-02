import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { InfoTooltip } from "@/components/ui/info-tooltip";
import { BONUS_CATEGORY_LABEL, netPay, type BonusCategory } from "@/lib/payroll/bonuses";
import { currentPeriod, resolvePeriod } from "@/lib/payroll/period";
import { ThisMonthCard } from "@/components/employee/this-month-card";
import { PayEventRefresh } from "@/components/notifications/pay-event-refresh";
import { DownloadPayslipButton } from "@/components/employee/download-payslip-button";

/** SRS 4.1.2, Heuristic 10 — Help and documentation: the actual rule
 *  behind a deduction, not just its label and amount. */
function explainDeduction(d: {
  deduction_type: string;
  hours_late: number | null;
  adjustment_reason: string | null;
}): string {
  switch (d.deduction_type) {
    case "late":
      return `Recorded because you clocked in ${d.hours_late ?? "some"} hour(s) after your work location's start time, past its grace period. Late deductions are charged per hour at your organization's rate.`;
    case "absent":
      return "Recorded because no clock-in was found for this day and no approved leave covered it.";
    case "manual":
      return d.adjustment_reason
        ? `Added manually by an administrator. Reason given: "${d.adjustment_reason}"`
        : "Added manually by an administrator. No reason was recorded — ask your HR admin if you'd like more detail.";
    default:
      return "Ask your administrator if you're unsure why this was applied.";
  }
}

export default async function PayslipPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const profile = await requireProfile();
  const { month: monthParam } = await searchParams;
  const { period: month, start, end } = resolvePeriod(monthParam);

  const supabase = await createClient();
  // Phase 19: once the month is closed, show the frozen snapshot — what the
  // payslip PDF contains — rather than today's live figures.
  const { data: entry } = await supabase
    .from("pay_period_entries")
    .select("base_salary, total_deductions, total_bonuses, bonus_lines, lines")
    .eq("employee_id", profile.id)
    .eq("period", month)
    .maybeSingle();

  type Row = {
    work_date: string;
    deduction_type: string;
    amount: number;
    hours_late: number | null;
    is_reversed: boolean;
    adjustment_reason: string | null;
  };
  let deductions: Row[];
  let total: number;
  let base: number;
  if (entry) {
    const lines = (entry.lines ?? []) as { work_date: string; type: string; amount: number; reason: string | null }[];
    deductions = lines
      .map((l) => ({
        work_date: l.work_date,
        deduction_type: l.type,
        amount: Number(l.amount),
        hours_late: null,
        is_reversed: false,
        adjustment_reason: l.reason,
      }))
      .reverse();
    total = Number(entry.total_deductions);
    base = Number(entry.base_salary ?? 0);
  } else {
    const { data } = await supabase
      .from("deductions")
      .select("work_date, deduction_type, amount, hours_late, is_reversed, adjustment_reason")
      .eq("employee_id", profile.id)
      .gte("work_date", start)
      .lte("work_date", end)
      .order("work_date", { ascending: false });
    deductions = (data ?? []).map((d) => ({ ...d, amount: Number(d.amount) }));
    total = deductions.filter((d) => !d.is_reversed).reduce((sum, d) => sum + d.amount, 0);
    base = profile.base_salary ?? 0;
  }

  // Bonuses: frozen lines for a closed month, live non-reversed rows otherwise.
  type BonusRow = { id: string; category: string; reason: string; amount: number };
  let bonusRows: BonusRow[];
  let bonusTotal: number;
  if (entry) {
    bonusRows = ((entry.bonus_lines ?? []) as BonusRow[]).map((b) => ({ ...b, amount: Number(b.amount) }));
    bonusTotal = Number(entry.total_bonuses);
  } else {
    const { data } = await supabase
      .from("bonuses")
      .select("id, category, reason, amount")
      .eq("employee_id", profile.id)
      .eq("pay_period", month)
      .eq("is_reversed", false)
      .order("created_at");
    bonusRows = (data ?? []).map((b) => ({ ...b, amount: Number(b.amount) }));
    bonusTotal = bonusRows.reduce((sum, b) => sum + b.amount, 0);
  }
  const hasSalary = entry ? entry.base_salary != null : profile.base_salary != null;

  // Phase 21 (FR-NTF-04): for the current, still-open month show the live
  // "This month" card. It is fed this page's own totals (same netPay()), so
  // the two can never disagree.
  const showLiveCard = !entry && hasSalary && month === currentPeriod();

  return (
    <div className="space-y-4">
      <PayEventRefresh profileId={profile.id} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold">Payslip</h1>
          {entry && <p className="text-xs text-muted">This month is closed — these figures are final.</p>}
        </div>
        <div className="flex items-center gap-2">
          <form method="get">
            <input
              type="month"
              name="month"
              defaultValue={month}
              onChange={(e) => e.target.form?.requestSubmit()}
              className="h-9 rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-primary"
            />
          </form>
          <DownloadPayslipButton period={month} hasSalary={hasSalary} />
        </div>
      </div>

      {!hasSalary ? (
        <Card className="text-sm text-muted">
          Your base salary hasn&apos;t been set yet — contact your administrator.
        </Card>
      ) : showLiveCard ? (
        <ThisMonthCard
          showPayslipLink={false}
          summary={{
            period: month,
            hasSalary: true,
            base,
            bonuses: bonusTotal,
            deductions: total,
            net: netPay(base, bonusTotal, total),
            bonusCount: bonusRows.length,
            deductionCount: deductions.filter((d) => !d.is_reversed).length,
          }}
        />
      ) : (
        <Card className="space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-muted">Base salary</span>
            <span>KES {base.toLocaleString()}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-muted">Bonuses</span>
            <span className="text-status-green">+KES {bonusTotal.toLocaleString()}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-muted">Total deductions</span>
            <span className="text-status-red">-KES {total.toLocaleString()}</span>
          </div>
          <div className="flex justify-between border-t border-border pt-2 text-sm font-semibold">
            <span>Net pay</span>
            <span>KES {netPay(base, bonusTotal, total).toLocaleString()}</span>
          </div>
        </Card>
      )}

      {bonusRows.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-medium">Bonuses</p>
          <div className="space-y-2">
            {bonusRows.map((b) => (
              <Card key={b.id} className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{BONUS_CATEGORY_LABEL[b.category as BonusCategory] ?? b.category}</p>
                  <p className="text-xs text-muted">{b.reason}</p>
                </div>
                <span className="shrink-0 text-sm font-medium text-status-green">+KES {b.amount.toLocaleString()}</span>
              </Card>
            ))}
          </div>
        </div>
      )}

      <div>
        <p className="mb-2 text-sm font-medium">Deduction breakdown</p>
        <div className="space-y-2">
          {deductions.map((d, i) => (
            <Card key={i} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="text-sm font-medium capitalize">
                    {d.deduction_type} — {d.work_date}
                  </p>
                  <InfoTooltip text={explainDeduction(d)} />
                </div>
                {d.hours_late != null && (
                  <p className="text-xs text-muted">{d.hours_late} hour(s) late</p>
                )}
                {d.is_reversed && <p className="text-xs text-status-green">Reversed</p>}
              </div>
              <span
                className={
                  "shrink-0 text-sm font-medium " +
                  (d.is_reversed ? "text-muted line-through" : "text-status-red")
                }
              >
                -KES {Number(d.amount).toLocaleString()}
              </span>
            </Card>
          ))}
          {deductions.length === 0 && (
            <Card className="text-center text-sm text-muted">
              No deductions this month.
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
