import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";

function csvEscape(value: string | number): string {
  const str = String(value);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

export async function GET(request: Request) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { searchParams } = new URL(request.url);
  const start = searchParams.get("start");
  const end = searchParams.get("end");
  if (!start || !end) {
    return NextResponse.json({ error: "start and end are required" }, { status: 400 });
  }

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

  const rows = [
    ["Employee", "Base Salary (KES)", "Total Deductions (KES)", "Net (KES)"],
    ...(employees ?? []).map((e) => {
      const base = e.base_salary ?? 0;
      const deducted = totalsByEmployee.get(e.id) ?? 0;
      return [e.full_name, base.toFixed(2), deducted.toFixed(2), (base - deducted).toFixed(2)];
    }),
  ];

  const csv = rows.map((row) => row.map(csvEscape).join(",")).join("\n");

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="payroll-${start}-to-${end}.csv"`,
    },
  });
}
