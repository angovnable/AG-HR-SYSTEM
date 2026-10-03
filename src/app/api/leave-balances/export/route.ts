import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { nairobiToday } from "@/lib/payroll/period";
import { leaveBalancesCsv } from "@/lib/leave/balance";
import { loadLeaveBalanceRows } from "@/lib/leave/report";

/**
 * Phase 25 (FR-LBL-07) — leave balances as CSV. Built from the same rows as
 * the report page (loadLeaveBalanceRows), so the file always matches the screen.
 */
export async function GET(request: Request) {
  const profile = await requireProfile();
  requireRole(profile, ["org_admin", "hr_admin", "super_admin"]);

  const { searchParams } = new URL(request.url);
  const yearParam = Number(searchParams.get("year") ?? nairobiToday().slice(0, 4));
  if (!Number.isInteger(yearParam) || yearParam < 2000 || yearParam > 2100) {
    return NextResponse.json({ error: "year must be a valid year" }, { status: 400 });
  }
  const department = searchParams.get("department") ?? undefined;

  const supabase = await createClient();
  const { rows } = await loadLeaveBalanceRows(supabase, yearParam, department);

  return new NextResponse(leaveBalancesCsv(yearParam, rows), {
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="leave-balances-${yearParam}.csv"`,
    },
  });
}
