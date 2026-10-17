import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { netPay } from "@/lib/payroll/bonuses";
import { isValidPeriod, periodBounds } from "@/lib/payroll/period";
import { requireProfile, requireRole } from "@/lib/auth/session";

function csvEscape(value: string | number): string {
  const str = String(value);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

export async function GET(request: Request) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { searchParams } = new URL(request.url);
  const month = searchParams.get("month");
  if (!isValidPeriod(month)) {
    return NextResponse.json({ error: "month (YYYY-MM) is required" }, { status: 400 });
  }
  const { start, end } = periodBounds(month);

  const supabase = await createClient();

  // Phase 19: a closed month exports from its snapshot, so the CSV always
  // matches the payslips that were issued.
  const { data: payPeriod } = await supabase
    .from("pay_periods")
    .select("status")
    .eq("period", month)
    .maybeSingle();

  let rows: (string | number)[][];
  if (payPeriod?.status === "closed") {
    const { data: entries } = await supabase
      .from("pay_period_entries")
      .select("employee_id, base_salary, total_deductions, total_bonuses, total_overtime, total_night_shift, net_pay")
      .eq("period", month);
    const { data: people } = await supabase.from("profiles").select("id, full_name");
    const names = new Map((people ?? []).map((p) => [p.id, p.full_name]));
    rows = [
      ["Employee", "Base Salary (KES)", "Total Bonuses (KES)", "Total Overtime (KES)", "Total Night Shifts (KES)", "Total Deductions (KES)", "Net (KES)"],
      ...(entries ?? [])
        .map((e) => [
          names.get(e.employee_id) ?? "Unknown",
          e.base_salary == null ? "" : Number(e.base_salary).toFixed(2),
          Number(e.total_bonuses).toFixed(2),
          Number(e.total_overtime).toFixed(2),
          Number(e.total_night_shift).toFixed(2),
          Number(e.total_deductions).toFixed(2),
          e.net_pay == null ? "" : Number(e.net_pay).toFixed(2),
        ])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ];
  } else {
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

    const { data: bonusRows } = await supabase
      .from("bonuses")
      .select("employee_id, amount, is_reversed")
      .eq("pay_period", month);
    const bonusesByEmployee = new Map<string, number>();
    for (const b of bonusRows ?? []) {
      if (b.is_reversed) continue;
      bonusesByEmployee.set(b.employee_id, (bonusesByEmployee.get(b.employee_id) ?? 0) + Number(b.amount));
    }

    // Phase 30: approved, non-reversed overtime for the month.
    const { data: overtimeRows } = await supabase
      .from("overtime_records")
      .select("employee_id, amount, is_reversed")
      .eq("pay_period", month)
      .eq("status", "approved");
    const overtimeByEmployee = new Map<string, number>();
    for (const o of overtimeRows ?? []) {
      if (o.is_reversed) continue;
      overtimeByEmployee.set(o.employee_id, (overtimeByEmployee.get(o.employee_id) ?? 0) + Number(o.amount ?? 0));
    }

    // Phase 31: approved, non-reversed night shifts for the month.
    const { data: nightRows } = await supabase
      .from("night_shifts")
      .select("employee_id, amount, is_reversed")
      .eq("pay_period", month)
      .eq("status", "approved");
    const nightByEmployee = new Map<string, number>();
    for (const n of nightRows ?? []) {
      if (n.is_reversed) continue;
      nightByEmployee.set(n.employee_id, (nightByEmployee.get(n.employee_id) ?? 0) + Number(n.amount ?? 0));
    }

    rows = [
      ["Employee", "Base Salary (KES)", "Total Bonuses (KES)", "Total Overtime (KES)", "Total Night Shifts (KES)", "Total Deductions (KES)", "Net (KES)"],
      ...(employees ?? []).map((e) => {
        const base = e.base_salary ?? 0;
        const bonuses = bonusesByEmployee.get(e.id) ?? 0;
        const overtime = overtimeByEmployee.get(e.id) ?? 0;
        const night = nightByEmployee.get(e.id) ?? 0;
        const deducted = totalsByEmployee.get(e.id) ?? 0;
        return [
          e.full_name,
          base.toFixed(2),
          bonuses.toFixed(2),
          overtime.toFixed(2),
          night.toFixed(2),
          deducted.toFixed(2),
          netPay(base, bonuses, deducted, overtime, night).toFixed(2),
        ];
      }),
    ];
  }

  const csv = rows.map((row) => row.map(csvEscape).join(",")).join("\n");

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="payroll-${month}${payPeriod?.status === "closed" ? "-closed" : ""}.csv"`,
    },
  });
}
