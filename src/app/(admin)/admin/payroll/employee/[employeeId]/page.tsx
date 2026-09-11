import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { ReverseDeductionButton } from "@/components/admin/reverse-deduction-button";
import { ManualDeductionForm } from "@/components/admin/manual-deduction-form";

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
    .select(
      "id, work_date, deduction_type, amount, hours_late, is_reversed, reversed_reason, adjustment_reason",
    )
    .eq("employee_id", employeeId)
    .order("work_date", { ascending: false });

  if (start) query = query.gte("work_date", start);
  if (end) query = query.lte("work_date", end);

  const { data: deductions } = await query;

  if (!employee) {
    return <p className="text-muted">Employee not found.</p>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">{employee.full_name}</h1>
        <p className="text-sm text-muted">
          Base salary:{" "}
          {employee.base_salary != null
            ? `KES ${employee.base_salary.toLocaleString()}`
            : "Not set"}
          {start && end && ` · ${start} to ${end}`}
        </p>
      </div>

      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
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
                    {d.hours_late != null && ` — ${d.hours_late}h late`}
                    {d.adjustment_reason && (
                      <div className="text-xs text-muted">
                        {d.adjustment_reason}
                      </div>
                    )}
                    {d.is_reversed && (
                      <div className="text-xs text-status-green">
                        Reversed
                        {d.reversed_reason ? ` — ${d.reversed_reason}` : ""}
                      </div>
                    )}
                  </td>
                  <td
                    className={
                      "px-4 py-3 text-right " +
                      (d.is_reversed
                        ? "text-muted line-through"
                        : "text-status-red")
                    }
                  >
                    KES {Number(d.amount).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {!d.is_reversed && (
                      <ReverseDeductionButton deductionId={d.id} />
                    )}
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

      <ManualDeductionForm employeeId={employeeId} />
    </div>
  );
}
