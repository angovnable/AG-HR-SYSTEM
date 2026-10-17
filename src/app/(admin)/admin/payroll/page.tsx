import Link from "next/link";
import { Download, Clock, Moon } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { BulkGeneratePayslipsButton } from "@/components/admin/bulk-generate-payslips-button";
import { PayPeriodControls } from "@/components/admin/pay-period-controls";
import { AwardBonusForm } from "@/components/admin/award-bonus-form";
import { ReverseBonusButton } from "@/components/admin/reverse-bonus-button";
import { BONUS_CATEGORY_LABEL, netPay, type BonusCategory } from "@/lib/payroll/bonuses";
import { canClosePeriod, currentPeriod, periodCloseAllowedAt, resolvePeriod } from "@/lib/payroll/period";
import type { Recipient } from "@/lib/recipients/selection";

function formatEat(date: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export default async function PayrollPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { month: monthParam } = await searchParams;
  const { period: month, start, end } = resolvePeriod(monthParam);

  const supabase = await createClient();
  const { data: employees } = await supabase
    .from("profiles")
    .select("id, full_name, base_salary")
    .eq("role", "employee")
    .order("full_name");

  const { data: payPeriod } = await supabase
    .from("pay_periods")
    .select("status, closed_at")
    .eq("period", month)
    .maybeSingle();
  const isClosed = payPeriod?.status === "closed";

  // FR-PRD-04: a closed month reads from its snapshot; an open one is live.
  const totalsByEmployee = new Map<string, number>();
  const baseByEmployee = new Map<string, number | null>();
  const bonusTotals = new Map<string, number>();
  const overtimeTotals = new Map<string, number>();
  const nightTotals = new Map<string, number>();
  if (isClosed) {
    const { data: entries } = await supabase
      .from("pay_period_entries")
      .select("employee_id, base_salary, total_deductions, total_bonuses, total_overtime, total_night_shift")
      .eq("period", month);
    for (const e of entries ?? []) {
      totalsByEmployee.set(e.employee_id, Number(e.total_deductions));
      bonusTotals.set(e.employee_id, Number(e.total_bonuses));
      overtimeTotals.set(e.employee_id, Number(e.total_overtime));
      nightTotals.set(e.employee_id, Number(e.total_night_shift));
      baseByEmployee.set(e.employee_id, e.base_salary);
    }
  } else {
    const { data: deductions } = await supabase
      .from("deductions")
      .select("employee_id, amount, is_reversed")
      .gte("work_date", start)
      .lte("work_date", end);
    for (const d of deductions ?? []) {
      if (d.is_reversed) continue;
      totalsByEmployee.set(d.employee_id, (totalsByEmployee.get(d.employee_id) ?? 0) + Number(d.amount));
    }
  }

  // Bonus ledger for the month (reversed rows included, flagged). Open months
  // sum it live; closed months already took their totals from the snapshot.
  const { data: bonusRows } = await supabase
    .from("bonuses")
    .select("id, employee_id, amount, category, reason, is_reversed, reversed_reason, created_at")
    .eq("pay_period", month)
    .order("created_at", { ascending: false });
  if (!isClosed) {
    for (const b of bonusRows ?? []) {
      if (b.is_reversed) continue;
      bonusTotals.set(b.employee_id, (bonusTotals.get(b.employee_id) ?? 0) + Number(b.amount));
    }
  }
  // Phase 30: approved overtime pays into the month of its date. A closed month
  // already took its totals from the snapshot above; an open one sums live.
  // Records still awaiting a decision are counted so they can't be forgotten
  // before the month is closed.
  const { data: overtimeRows } = await supabase
    .from("overtime_records")
    .select("employee_id, amount, status, is_reversed")
    .eq("pay_period", month)
    .eq("status", "approved");
  if (!isClosed) {
    for (const o of overtimeRows ?? []) {
      if (o.is_reversed) continue;
      overtimeTotals.set(o.employee_id, (overtimeTotals.get(o.employee_id) ?? 0) + Number(o.amount ?? 0));
    }
  }
  // Phase 31: approved night shifts pay into the month of the shift's START date.
  const { data: nightRows } = await supabase
    .from("night_shifts")
    .select("employee_id, amount, is_reversed")
    .eq("pay_period", month)
    .eq("status", "approved");
  if (!isClosed) {
    for (const n of nightRows ?? []) {
      if (n.is_reversed) continue;
      nightTotals.set(n.employee_id, (nightTotals.get(n.employee_id) ?? 0) + Number(n.amount ?? 0));
    }
  }
  // Shifts still awaiting a decision whose date has passed, so they can't be forgotten before closing.
  const { count: undecidedNight } = await supabase
    .from("night_shifts")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending")
    .gte("shift_date", start)
    .lte("shift_date", end);
  const { count: undecidedOvertime } = await supabase
    .from("overtime_records")
    .select("id", { count: "exact", head: true })
    .in("status", ["open", "pending"])
    .gte("work_date", start)
    .lte("work_date", end);
  const nameById = new Map((employees ?? []).map((e) => [e.id, e.full_name]));

  // Awards always land in the CURRENT Nairobi month, so only offer the form there.
  const canAward = month === currentPeriod();
  let recipients: Recipient[] = [];
  let departments: { id: string; name: string }[] = [];
  let workLocations: { id: string; name: string }[] = [];
  if (canAward) {
    const [{ data: people }, { data: depts }, { data: locs }] = await Promise.all([
      supabase
        .from("profiles")
        .select("id, full_name, job_title, role, department_id, work_location_id")
        .eq("role", "employee")
        .eq("status", "active")
        .order("full_name")
        .returns<Recipient[]>(),
      supabase.from("departments").select("id, name").eq("status", "active").order("name"),
      supabase.from("work_locations").select("id, name").eq("status", "active").order("name"),
    ]);
    recipients = people ?? [];
    departments = depts ?? [];
    workLocations = locs ?? [];
  }

  const salaryOf = (e: { id: string; base_salary: number | null }) =>
    isClosed ? (baseByEmployee.get(e.id) ?? null) : e.base_salary;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Payroll</h1>
          <p className="text-sm text-muted">
            {start} to {end}
            {isClosed ? " · figures frozen from the closing snapshot" : ""}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <PayPeriodControls
            period={month}
            status={isClosed ? "closed" : "open"}
            canClose={canClosePeriod(month)}
            closeAllowedLabel={`from ${formatEat(periodCloseAllowedAt(month))} EAT`}
            closedAt={payPeriod?.closed_at ? formatEat(new Date(payPeriod.closed_at)) : null}
          />
          <form method="get" className="flex items-center gap-2">
            <input
              type="month"
              name="month"
              defaultValue={month}
              className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm outline-none focus:border-primary sm:w-auto"
            />
            <button type="submit" className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium">
              View
            </button>
          </form>
          <a
            href={`/api/payroll/export?month=${month}`}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium"
          >
            <Download size={14} />
            Export CSV
          </a>
          <BulkGeneratePayslipsButton period={month} isClosed={isClosed} />
        </div>
      </div>

      {(undecidedOvertime ?? 0) > 0 && (
        <Link
          href="/admin/overtime"
          className="flex items-center gap-2 rounded-lg bg-status-amber-bg px-3 py-2 text-sm font-medium text-status-amber"
        >
          <Clock size={14} />
          {undecidedOvertime === 1
            ? "1 overtime record in this month is still awaiting a decision."
            : `${undecidedOvertime} overtime records in this month are still awaiting a decision.`}
          {isClosed ? " This month is closed — reopen it to approve them." : ""}
        </Link>
      )}

      {(undecidedNight ?? 0) > 0 && (
        <Link
          href="/admin/night-shifts"
          className="flex items-center gap-2 rounded-lg bg-status-amber-bg px-3 py-2 text-sm font-medium text-status-amber"
        >
          <Moon size={14} />
          {undecidedNight === 1
            ? "1 night shift in this month is still awaiting a decision."
            : `${undecidedNight} night shifts in this month are still awaiting a decision.`}
          {isClosed ? " This month is closed — reopen it to approve them." : ""}
        </Link>
      )}

      {canAward ? (
        <AwardBonusForm recipients={recipients} departments={departments} workLocations={workLocations} />
      ) : (
        <p className="text-xs text-muted">Bonuses are awarded into the current month only — switch to it to award one.</p>
      )}

      {/* Table — md and up */}
      <Card className="hidden overflow-hidden p-0 md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-background text-left text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Employee</th>
                <th className="px-4 py-3 font-medium text-right">Base salary</th>
                <th className="px-4 py-3 font-medium text-right">Bonuses</th>
                <th className="px-4 py-3 font-medium text-right">Overtime</th>
                <th className="px-4 py-3 font-medium text-right">Night shifts</th>
                <th className="px-4 py-3 font-medium text-right">Deductions</th>
                <th className="px-4 py-3 font-medium text-right">Net</th>
                <th className="px-4 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {employees?.map((employee) => {
                const deducted = totalsByEmployee.get(employee.id) ?? 0;
                const salary = salaryOf(employee);
                const base = salary ?? 0;
                const bonuses = bonusTotals.get(employee.id) ?? 0;
                const overtime = overtimeTotals.get(employee.id) ?? 0;
                const night = nightTotals.get(employee.id) ?? 0;
                return (
                  <tr key={employee.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-3 font-medium">{employee.full_name}</td>
                    <td className="px-4 py-3 text-right">
                      {salary != null ? `KES ${base.toLocaleString()}` : "Not set"}
                    </td>
                    <td className="px-4 py-3 text-right text-status-green">
                      {bonuses > 0 ? `+KES ${bonuses.toLocaleString()}` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right text-status-green">
                      {overtime > 0 ? `+KES ${overtime.toLocaleString()}` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right text-status-green">
                      {night > 0 ? `+KES ${night.toLocaleString()}` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right text-status-red">
                      {deducted > 0 ? `-KES ${deducted.toLocaleString()}` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right font-medium">
                      {salary != null ? `KES ${netPay(base, bonuses, deducted, overtime, night).toLocaleString()}` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/admin/payroll/employee/${employee.id}?start=${start}&end=${end}`}
                        className="text-sm text-primary underline"
                      >
                        Details
                      </Link>
                    </td>
                  </tr>
                );
              })}
              {employees?.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted">
                    No employees yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Card list — below md */}
      <div className="space-y-3 md:hidden">
        {employees?.map((employee) => {
          const deducted = totalsByEmployee.get(employee.id) ?? 0;
          const salary = salaryOf(employee);
                const base = salary ?? 0;
                const bonuses = bonusTotals.get(employee.id) ?? 0;
          const overtime = overtimeTotals.get(employee.id) ?? 0;
          const night = nightTotals.get(employee.id) ?? 0;
          return (
            <Card key={employee.id} className="space-y-3">
              <p className="font-medium">{employee.full_name}</p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                <dt className="text-xs text-muted">Base salary</dt>
                <dd className="text-right">
                  {salary != null ? `KES ${base.toLocaleString()}` : "Not set"}
                </dd>
                <dt className="text-xs text-muted">Bonuses</dt>
                <dd className="text-right text-status-green">
                  {bonuses > 0 ? `+KES ${bonuses.toLocaleString()}` : "—"}
                </dd>
                <dt className="text-xs text-muted">Overtime</dt>
                <dd className="text-right text-status-green">
                  {overtime > 0 ? `+KES ${overtime.toLocaleString()}` : "—"}
                </dd>
                <dt className="text-xs text-muted">Night shifts</dt>
                <dd className="text-right text-status-green">
                  {night > 0 ? `+KES ${night.toLocaleString()}` : "—"}
                </dd>
                <dt className="text-xs text-muted">Deductions</dt>
                <dd className="text-right text-status-red">
                  {deducted > 0 ? `-KES ${deducted.toLocaleString()}` : "—"}
                </dd>
                <dt className="text-xs text-muted">Net</dt>
                <dd className="text-right font-medium">
                  {salary != null ? `KES ${netPay(base, bonuses, deducted, overtime, night).toLocaleString()}` : "—"}
                </dd>
              </dl>
              <div className="border-t border-border pt-3 text-right">
                <Link
                  href={`/admin/payroll/employee/${employee.id}?start=${start}&end=${end}`}
                  className="text-sm text-primary underline"
                >
                  Details
                </Link>
              </div>
            </Card>
          );
        })}
        {employees?.length === 0 && (
          <Card className="py-8 text-center text-muted">No employees yet.</Card>
        )}
      </div>

      <div className="space-y-2">
        <h2 className="text-lg font-semibold">Bonuses — {month}</h2>
        {(bonusRows ?? []).map((b) => (
          <Card key={b.id} className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">
                {nameById.get(b.employee_id) ?? "Former employee"} · {BONUS_CATEGORY_LABEL[b.category as BonusCategory] ?? b.category}
              </p>
              <p className="text-xs text-muted">{b.reason}</p>
              {b.is_reversed && (
                <p className="text-xs text-status-green">
                  Reversed{b.reversed_reason ? ` — ${b.reversed_reason}` : ""}
                </p>
              )}
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1">
              <span className={"text-sm font-medium " + (b.is_reversed ? "text-muted line-through" : "text-status-green")}>
                +KES {Number(b.amount).toLocaleString()}
              </span>
              {!b.is_reversed && !isClosed && <ReverseBonusButton bonusId={b.id} />}
            </div>
          </Card>
        ))}
        {(bonusRows ?? []).length === 0 && (
          <Card className="py-6 text-center text-sm text-muted">No bonuses in this period.</Card>
        )}
      </div>
    </div>
  );
}
