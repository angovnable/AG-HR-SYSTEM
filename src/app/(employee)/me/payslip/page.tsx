import { createClient } from "@/lib/supabase/server";
import { requireProfile } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";

function monthBounds(monthParam?: string) {
  const now = new Date();
  const [year, month] = (monthParam ?? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`)
    .split("-")
    .map(Number);
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 0));
  return {
    month: `${year}-${String(month).padStart(2, "0")}`,
    start: start.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
  };
}

export default async function PayslipPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const profile = await requireProfile();
  const { month: monthParam } = await searchParams;
  const { month, start, end } = monthBounds(monthParam);

  const supabase = await createClient();
  const { data: deductions } = await supabase
    .from("deductions")
    .select("work_date, deduction_type, amount, hours_late, is_reversed")
    .eq("employee_id", profile.id)
    .gte("work_date", start)
    .lte("work_date", end)
    .order("work_date", { ascending: false });

  const total = (deductions ?? [])
    .filter((d) => !d.is_reversed)
    .reduce((sum, d) => sum + Number(d.amount), 0);
  const base = profile.base_salary ?? 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Payslip</h1>
        <form method="get">
          <input
            type="month"
            name="month"
            defaultValue={month}
            onChange={(e) => e.target.form?.requestSubmit()}
            className="h-9 rounded-lg border border-border bg-surface px-2 text-sm outline-none focus:border-primary"
          />
        </form>
      </div>

      {profile.base_salary == null ? (
        <Card className="text-sm text-muted">
          Your base salary hasn&apos;t been set yet — contact your administrator.
        </Card>
      ) : (
        <Card className="space-y-2">
          <div className="flex justify-between text-sm">
            <span className="text-muted">Base salary</span>
            <span>KES {base.toLocaleString()}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-muted">Total deductions</span>
            <span className="text-status-red">-KES {total.toLocaleString()}</span>
          </div>
          <div className="flex justify-between border-t border-border pt-2 text-sm font-semibold">
            <span>Net pay</span>
            <span>KES {(base - total).toLocaleString()}</span>
          </div>
        </Card>
      )}

      <div>
        <p className="mb-2 text-sm font-medium">Deduction breakdown</p>
        <div className="space-y-2">
          {deductions?.map((d, i) => (
            <Card key={i} className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium capitalize">
                  {d.deduction_type} — {d.work_date}
                </p>
                {d.hours_late != null && (
                  <p className="text-xs text-muted">{d.hours_late} hour(s) late</p>
                )}
                {d.is_reversed && <p className="text-xs text-status-green">Reversed</p>}
              </div>
              <span
                className={
                  "text-sm font-medium " + (d.is_reversed ? "text-muted line-through" : "text-status-red")
                }
              >
                -KES {Number(d.amount).toLocaleString()}
              </span>
            </Card>
          ))}
          {deductions?.length === 0 && (
            <Card className="text-center text-sm text-muted">
              No deductions this month.
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
