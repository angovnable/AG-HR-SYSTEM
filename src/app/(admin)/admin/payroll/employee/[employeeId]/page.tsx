import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { ReverseDeductionButton } from "@/components/admin/reverse-deduction-button";
import { ManualDeductionForm } from "@/components/admin/manual-deduction-form";
import { AwardBonusForm } from "@/components/admin/award-bonus-form";
import { ReverseBonusButton } from "@/components/admin/reverse-bonus-button";
import { BONUS_CATEGORY_LABEL, type BonusCategory } from "@/lib/payroll/bonuses";

export default async function EmployeePayrollDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ employeeId: string }>;
  searchParams: Promise<{ start?: string; end?: string }>;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { employeeId } = await params;
  const { start, end } = await searchParams;

  const supabase = await createClient();
  const { data: employee } = await supabase
    .from("profiles")
    .select("id, full_name, base_salary")
    .eq("id", employeeId)
    .single();

  let query = supabase
    .from("deductions")
    .select("id, work_date, deduction_type, amount, hours_late, is_reversed, reversed_reason, adjustment_reason, late_minutes, converted_from_lateness")
    .eq("employee_id", employeeId)
    .order("work_date", { ascending: false });

  if (start) query = query.gte("work_date", start);
  if (end) query = query.lte("work_date", end);

  const { data: deductions } = await query;

  // Bonuses for the same window (pay_period is YYYY-MM, so compare months).
  let bonusQuery = supabase
    .from("bonuses")
    .select("id, amount, category, reason, pay_period, is_reversed, reversed_reason")
    .eq("employee_id", employeeId)
    .order("created_at", { ascending: false });
  if (start) bonusQuery = bonusQuery.gte("pay_period", start.slice(0, 7));
  if (end) bonusQuery = bonusQuery.lte("pay_period", end.slice(0, 7));
  const { data: bonuses } = await bonusQuery;
  const { data: closedRows } = await supabase.from("pay_periods").select("period").eq("status", "closed");
  const closed = new Set((closedRows ?? []).map((r) => r.period));

  if (!employee) {
    return <p className="text-muted">Employee not found.</p>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{employee.full_name}</h1>
        <p className="text-sm text-muted">
          Base salary: {employee.base_salary != null ? `KES ${employee.base_salary.toLocaleString()}` : "Not set"}
          {start && end && ` · ${start} to ${end}`}
        </p>
      </div>

      {/* Table — md and up */}
      <Card className="hidden overflow-hidden p-0 md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-background text-left text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Reason</th>
                <th className="px-4 py-3 font-medium text-right">Amount</th>
                <th className="px-4 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {deductions?.map((d) => (
                <tr key={d.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3">{d.work_date}</td>
                  <td className="px-4 py-3">
                    <span className="capitalize">{d.deduction_type}</span>
                    {d.converted_from_lateness && (
                      <span className="ml-1 rounded bg-status-amber-bg px-1.5 py-0.5 text-xs font-medium text-status-amber">
                        Converted from lateness
                      </span>
                    )}
                    {d.late_minutes != null && ` — ${d.late_minutes} min late`}
                    {d.hours_late != null && ` — ${d.hours_late}h late`}
                    {d.adjustment_reason && (
                      <div className="text-xs text-muted">{d.adjustment_reason}</div>
                    )}
                    {d.is_reversed && (
                      <div className="text-xs text-status-green">
                        Reversed{d.reversed_reason ? ` — ${d.reversed_reason}` : ""}
                      </div>
                    )}
                  </td>
                  <td
                    className={
                      "px-4 py-3 text-right " +
                      (d.is_reversed ? "text-muted line-through" : "text-status-red")
                    }
                  >
                    KES {Number(d.amount).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {!d.is_reversed && <ReverseDeductionButton deductionId={d.id} />}
                  </td>
                </tr>
              ))}
              {deductions?.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-muted">
                    No deductions in this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Card list — below md */}
      <div className="space-y-3 md:hidden">
        {deductions?.map((d) => (
          <Card key={d.id} className="space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium capitalize">{d.deduction_type}</p>
                <p className="text-xs text-muted">{d.work_date}</p>
              </div>
              <span
                className={
                  "text-sm font-medium " +
                  (d.is_reversed ? "text-muted line-through" : "text-status-red")
                }
              >
                KES {Number(d.amount).toLocaleString()}
              </span>
            </div>
            {d.converted_from_lateness && (
              <p className="text-xs font-medium text-status-amber">Converted from lateness</p>
            )}
            {d.late_minutes != null && (
              <p className="text-xs text-muted">{d.late_minutes} min late</p>
            )}
            {d.hours_late != null && (
              <p className="text-xs text-muted">{d.hours_late}h late</p>
            )}
            {d.adjustment_reason && <p className="text-xs text-muted">{d.adjustment_reason}</p>}
            {d.is_reversed && (
              <p className="text-xs text-status-green">
                Reversed{d.reversed_reason ? ` — ${d.reversed_reason}` : ""}
              </p>
            )}
            {!d.is_reversed && (
              <div className="border-t border-border pt-2 text-right">
                <ReverseDeductionButton deductionId={d.id} />
              </div>
            )}
          </Card>
        ))}
        {deductions?.length === 0 && (
          <Card className="py-8 text-center text-muted">No deductions in this period.</Card>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Bonuses</h2>
          <AwardBonusForm fixedEmployee={{ id: employee.id, full_name: employee.full_name }} />
        </div>
        {(bonuses ?? []).map((b) => (
          <Card key={b.id} className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">
                {BONUS_CATEGORY_LABEL[b.category as BonusCategory] ?? b.category} · {b.pay_period}
              </p>
              <p className="text-xs text-muted">{b.reason}</p>
              {b.is_reversed && (
                <p className="text-xs text-status-green">Reversed{b.reversed_reason ? ` — ${b.reversed_reason}` : ""}</p>
              )}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <span className={"text-sm font-medium " + (b.is_reversed ? "text-muted line-through" : "text-status-green")}>
                +KES {Number(b.amount).toLocaleString()}
              </span>
              {!b.is_reversed && !closed.has(b.pay_period) && <ReverseBonusButton bonusId={b.id} />}
            </div>
          </Card>
        ))}
        {(bonuses ?? []).length === 0 && (
          <Card className="py-6 text-center text-sm text-muted">No bonuses in this period.</Card>
        )}
      </div>

      <ManualDeductionForm employeeId={employeeId} />
    </div>
  );
}
