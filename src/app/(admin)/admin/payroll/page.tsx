import Link from "next/link";
import { Download } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { Card } from "@/components/ui/card";
import { BulkGeneratePayslipsButton } from "@/components/admin/bulk-generate-payslips-button";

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

export default async function PayrollPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { month: monthParam } = await searchParams;
  const { month, start, end } = monthBounds(monthParam);

  const supabase = await createClient();
  const { data: employees } = await supabase
    .from("profiles")
    .select("id, full_name, base_salary")
    .eq("role", "employee")
    .order("full_name");

  const { data: deductions } = await supabase
    .from("deductions")
    .select("employee_id, amount, is_reversed")
    .gte("work_date", start)
    .lte("work_date", end);

  const totalsByEmployee = new Map<string, number>();
  for (const d of deductions ?? []) {
    if (d.is_reversed) continue;
    totalsByEmployee.set(d.employee_id, (totalsByEmployee.get(d.employee_id) ?? 0) + Number(d.amount));
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Payroll</h1>
          <p className="text-sm text-muted">{start} to {end}</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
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
            href={`/api/payroll/export?start=${start}&end=${end}`}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm font-medium"
          >
            <Download size={14} />
            Export CSV
          </a>
          <BulkGeneratePayslipsButton period={month} />
        </div>
      </div>

      {/* Table — md and up */}
      <Card className="hidden overflow-hidden p-0 md:block">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border bg-background text-left text-xs uppercase text-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Employee</th>
                <th className="px-4 py-3 font-medium text-right">Base salary</th>
                <th className="px-4 py-3 font-medium text-right">Deductions</th>
                <th className="px-4 py-3 font-medium text-right">Net</th>
                <th className="px-4 py-3 font-medium" />
              </tr>
            </thead>
            <tbody>
              {employees?.map((employee) => {
                const deducted = totalsByEmployee.get(employee.id) ?? 0;
                const base = employee.base_salary ?? 0;
                return (
                  <tr key={employee.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-3 font-medium">{employee.full_name}</td>
                    <td className="px-4 py-3 text-right">
                      {employee.base_salary != null ? `KES ${base.toLocaleString()}` : "Not set"}
                    </td>
                    <td className="px-4 py-3 text-right text-status-red">
                      {deducted > 0 ? `-KES ${deducted.toLocaleString()}` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right font-medium">
                      {employee.base_salary != null ? `KES ${(base - deducted).toLocaleString()}` : "—"}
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
                  <td colSpan={5} className="px-4 py-8 text-center text-muted">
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
          const base = employee.base_salary ?? 0;
          return (
            <Card key={employee.id} className="space-y-3">
              <p className="font-medium">{employee.full_name}</p>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                <dt className="text-xs text-muted">Base salary</dt>
                <dd className="text-right">
                  {employee.base_salary != null ? `KES ${base.toLocaleString()}` : "Not set"}
                </dd>
                <dt className="text-xs text-muted">Deductions</dt>
                <dd className="text-right text-status-red">
                  {deducted > 0 ? `-KES ${deducted.toLocaleString()}` : "—"}
                </dd>
                <dt className="text-xs text-muted">Net</dt>
                <dd className="text-right font-medium">
                  {employee.base_salary != null ? `KES ${(base - deducted).toLocaleString()}` : "—"}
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
    </div>
  );
}
