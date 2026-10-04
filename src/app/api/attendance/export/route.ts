import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { nonDeductibleLabel } from "@/lib/attendance/day-display";
import { loadDepartmentResolver } from "@/lib/org-structure/department-history";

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
    .select("id, full_name, department_id")
    .eq("role", "employee");

  const namesById = new Map((employees ?? []).map((e) => [e.id, e.full_name]));
  const currentDepartmentId = new Map((employees ?? []).map((e) => [e.id, e.department_id]));
  // Department as it was on each row's date (FR-EMP-05).
  const resolver = await loadDepartmentResolver(supabase);

  const { data: days } = await supabase
    .from("attendance_days")
    .select("employee_id, work_date, status, minutes_late, first_clock_in_at, is_manual_override, non_deductible_reason")
    .gte("work_date", start)
    .lte("work_date", end)
    .order("work_date", { ascending: true });

  const rows = [
    ["Employee", "Department", "Date", "Status", "Minutes Late", "First Clock-In", "Manual Override", "Day Type"],
    ...(days ?? []).map((d) => [
      namesById.get(d.employee_id) ?? d.employee_id,
      resolver.nameOn(d.employee_id, currentDepartmentId.get(d.employee_id) ?? null, d.work_date) ?? "",
      d.work_date,
      d.status,
      String(d.minutes_late ?? 0),
      d.first_clock_in_at ?? "",
      d.is_manual_override ? "Yes" : "No",
      nonDeductibleLabel(d.non_deductible_reason) ?? "",
    ]),
  ];

  const csv = rows.map((row) => row.map(csvEscape).join(",")).join("\n");

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="attendance-${start}-to-${end}.csv"`,
    },
  });
}
